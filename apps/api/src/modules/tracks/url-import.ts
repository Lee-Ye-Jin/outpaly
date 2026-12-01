// 링크로 음악 가져오기: 서버가 주소에서 파일을 받아 임시 파일로 저장한다. (등록은 업로드와 같은 검사를 거친다)
//
// 서버가 남의 주소로 요청을 보내는 기능이라 내부망을 엿보는 데 쓰이지 않게 막는다 (SSRF):
// - http/https, 기본 포트(80/443)만. 주소에 아이디·비밀번호를 넣을 수 없다
// - 호스트 이름을 직접 풀어 보고, 공인 IP 가 아니면(사설·루프백·링크로컬·멀티캐스트 등) 거절한다.
//   요청은 확인한 그 IP 로 보낸다 (확인 뒤 DNS 를 바꿔 내부 주소로 보내는 공격 방지)
// - 리다이렉트도 한 번씩 같은 검사. 최대 5번
// - 크기 100MB, 전체 2분 제한. 웹 페이지(HTML)는 거절
// 유튜브·음원 서비스 링크는 지원하지 않는다 (이용약관·저작권). 파일을 직접 가리키는 링크만.

import { createWriteStream } from 'node:fs';
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

export class UrlImportError extends Error {}

// ---------- 공인 IP 인지 ----------

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // 통신사 내부(CGNAT)
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // 링크로컬 (클라우드 메타데이터 169.254.169.254 포함)
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // 멀티캐스트
  ['240.0.0.0', 4] // 예약 + 브로드캐스트
] as const)
  blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96], // IPv4 변환 주소
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7], // 고유 로컬
  ['fe80::', 10], // 링크로컬
  ['ff00::', 8] // 멀티캐스트
] as const)
  blocked.addSubnet(net, prefix, 'ipv6');

/** 인터넷의 공인 주소인가. IPv4 를 담은 IPv6(::ffff:a.b.c.d)는 안쪽 IPv4 로 판단 */
export function isPublicAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return isPublicAddress(mapped[1]!);
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family === 6) return !blocked.check(ip, 'ipv6');
  return false;
}

/** 테스트에서만 로컬 테스트 서버를 쓸 수 있게 (운영에서는 절대 켜지지 않는다) */
const allowPrivateForTests = () => process.env.NODE_ENV === 'test' && process.env.URL_IMPORT_ALLOW_PRIVATE === '1';

// ---------- 공유 링크 → 직접 받기 링크 ----------

/** Google Drive·Dropbox 공유 링크를 파일을 바로 받는 주소로 바꾼다. 나머지는 그대로 */
export function directDownloadUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new UrlImportError('링크 형식이 올바르지 않아요.');
  }
  const host = url.hostname.toLowerCase();
  if (host === 'drive.google.com') {
    const id = /\/file\/d\/([\w-]+)/.exec(url.pathname)?.[1] ?? url.searchParams.get('id');
    if (id) return new URL(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`);
  }
  if (host === 'www.dropbox.com' || host === 'dropbox.com') {
    url.searchParams.set('dl', '1');
    return url;
  }
  if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)spotify\.com$|(^|\.)melon\.com$|(^|\.)music\.apple\.com$|(^|\.)soundcloud\.com$/.test(host)) {
    throw new UrlImportError('음원·동영상 서비스의 링크는 가져올 수 없어요. 직접 가진 MP3·WAV 파일의 링크를 넣어 주세요.');
  }
  return url;
}

// ---------- 받기 ----------

export interface DownloadResult {
  size: number;
  /** Content-Disposition 이나 주소에서 얻은 파일 이름 */
  filename: string | null;
}

function checkUrl(url: URL) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UrlImportError('http 또는 https 링크만 가져올 수 있어요.');
  if (url.username || url.password) throw new UrlImportError('아이디·비밀번호가 들어간 링크는 쓸 수 없어요.');
  if (url.port && url.port !== '80' && url.port !== '443' && !allowPrivateForTests()) {
    throw new UrlImportError('기본 포트(80·443)의 링크만 가져올 수 있어요.');
  }
}

/** 호스트를 풀어 공인 IP 하나를 고른다. 하나라도 내부 주소면 거절 (섞어 두고 내부로 보내는 수법 방지) */
async function resolvePublic(hostname: string): Promise<{ address: string; family: number }> {
  const host = hostname.replace(/^\[|\]$/g, '');
  const literal = isIP(host);
  const addrs = literal ? [{ address: host, family: literal }] : await lookup(host, { all: true }).catch(() => []);
  if (addrs.length === 0) throw new UrlImportError('링크의 주소를 찾을 수 없어요.');
  if (!allowPrivateForTests() && addrs.some((a) => !isPublicAddress(a.address))) {
    throw new UrlImportError('내부 네트워크 주소로는 가져올 수 없어요.');
  }
  return addrs[0]!;
}

function filenameFrom(disposition: string | undefined, url: URL): string | null {
  if (disposition) {
    const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(disposition)?.[1];
    if (star) {
      try {
        return decodeURIComponent(star.trim()).slice(0, 255);
      } catch {
        // 아래로
      }
    }
    const plain = /filename\s*=\s*"?([^";]+)"?/.exec(disposition)?.[1];
    if (plain?.trim()) return plain.trim().slice(0, 255);
  }
  const last = url.pathname.split('/').filter(Boolean).pop();
  if (!last) return null;
  try {
    return decodeURIComponent(last).slice(0, 255);
  } catch {
    return last.slice(0, 255);
  }
}

/** 주소에서 파일을 받아 dest 에 저장한다 */
export async function downloadToFile(
  startUrl: URL,
  dest: string,
  opts: { maxBytes: number; timeoutMs?: number; maxRedirects?: number }
): Promise<DownloadResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 120_000);
  try {
    let url = startUrl;
    for (let hop = 0; hop <= (opts.maxRedirects ?? 5); hop++) {
      checkUrl(url);
      const target = await resolvePublic(url.hostname);
      const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
        const mod = url.protocol === 'https:' ? https : http;
        const req = mod.get(
          url,
          {
            signal: ctrl.signal,
            headers: { 'user-agent': 'OutPaly-Import/1.0', accept: 'audio/*,application/octet-stream;q=0.9,*/*;q=0.5' },
            // 확인한 그 IP 로만 연결한다 (TLS 인증서 확인은 원래 호스트 이름으로)
            lookup: (_host, options, cb) => {
              if ((options as { all?: boolean }).all) cb(null, [target] as never, undefined as never);
              else cb(null, target.address, target.family);
            }
          },
          resolve
        );
        req.on('error', reject);
      });

      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        url = new URL(res.headers.location, url);
        continue;
      }
      if (status < 200 || status >= 300) {
        res.resume();
        throw new UrlImportError(
          status === 404 ? '링크의 파일을 찾을 수 없어요 (404).' : status === 401 || status === 403 ? '권한이 없어 받을 수 없어요. 링크 공유 설정을 "링크가 있는 모든 사용자"로 바꿔 주세요.' : `파일을 받지 못했어요 (응답 ${status}).`
        );
      }
      const type = String(res.headers['content-type'] ?? '').toLowerCase();
      if (type.startsWith('text/html')) {
        res.resume();
        throw new UrlImportError(
          url.hostname === 'drive.google.com' || url.hostname.endsWith('.google.com') || url.hostname.endsWith('googleusercontent.com')
            ? '구글 드라이브가 파일 대신 확인 페이지를 보냈어요. 공유 설정을 확인하거나, 큰 파일은 직접 올려 주세요.'
            : '링크가 파일이 아니라 웹 페이지예요. MP3·WAV 파일을 바로 받는 링크를 넣어 주세요.'
        );
      }
      const declared = Number(res.headers['content-length'] ?? 0);
      if (declared > opts.maxBytes) {
        res.resume();
        throw new UrlImportError(`파일이 너무 커요 (최대 ${Math.round(opts.maxBytes / 1024 / 1024)}MB).`);
      }
      let size = 0;
      const limit = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          size += chunk.length;
          if (size > opts.maxBytes) cb(new UrlImportError(`파일이 너무 커요 (최대 ${Math.round(opts.maxBytes / 1024 / 1024)}MB).`));
          else cb(null, chunk);
        }
      });
      await pipeline(res, limit, createWriteStream(dest), { signal: ctrl.signal });
      if (size === 0) throw new UrlImportError('받은 파일이 비어 있어요.');
      return { size, filename: filenameFrom(res.headers['content-disposition'], url) };
    }
    throw new UrlImportError('리다이렉트가 너무 많아요.');
  } catch (e) {
    if (e instanceof UrlImportError) throw e;
    if (ctrl.signal.aborted) throw new UrlImportError('파일을 받는 데 너무 오래 걸려요 (2분). 직접 올려 주세요.');
    throw new UrlImportError('파일을 받지 못했어요. 링크를 확인해 주세요.');
  } finally {
    clearTimeout(timer);
  }
}
