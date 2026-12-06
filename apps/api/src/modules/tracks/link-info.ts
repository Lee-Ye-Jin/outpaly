// 원곡 링크에서 곡 정보(제목·채널)만 읽는다. 유튜브·스포티파이가 공개로 제공하는 oEmbed 를 쓴다.
// - 음원·영상은 받지 않는다 (각 서비스 약관상 추출 금지). 사용자는 음원 파일을 따로 올린다
// - 요청 주소는 고정된 oEmbed 주소뿐이라 사용자가 서버를 임의의 주소로 보내게 할 수 없다
// - API 키가 필요 없다

import type { LookupTrackLinkResponse } from '@outpaly/shared';

export class LinkInfoError extends Error {}

type Provider = LookupTrackLinkResponse['provider'];

/** 지원하는 링크인지 확인하고 정리된 원곡 링크를 돌려준다 */
export function parseMusicLink(raw: string): { provider: Provider; url: string } {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new LinkInfoError('링크 형식이 올바르지 않아요.');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new LinkInfoError('http(s) 링크만 쓸 수 있어요.');
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
  if (host === 'youtu.be') {
    const id = u.pathname.slice(1).split('/')[0] ?? '';
    if (/^[\w-]{6,20}$/.test(id)) return { provider: 'youtube', url: `https://www.youtube.com/watch?v=${id}` };
  }
  if (host === 'youtube.com' || host === 'music.youtube.com') {
    const id = u.searchParams.get('v') ?? /^\/(?:shorts|live)\/([\w-]+)/.exec(u.pathname)?.[1] ?? '';
    if (/^[\w-]{6,20}$/.test(id)) return { provider: 'youtube', url: `https://www.youtube.com/watch?v=${id}` };
  }
  if (host === 'open.spotify.com') {
    const m = /^\/(?:intl-[\w-]+\/)?track\/([A-Za-z0-9]{10,30})/.exec(u.pathname);
    if (m) return { provider: 'spotify', url: `https://open.spotify.com/track/${m[1]}` };
  }
  throw new LinkInfoError('유튜브 영상이나 스포티파이 곡 링크만 정보를 읽을 수 있어요.');
}

/** "가수 - 제목 (Official Video)" 같은 유튜브 제목을 나눈다. 채널 이름의 " - Topic"·"VEVO" 도 정리 */
export function splitYoutubeTitle(title: string, channel: string | null): { title: string; artist: string | null } {
  const clean = (s: string) =>
    s
      .replace(/\s*[([【][^)\]】]*(official|music video|m\/?v|lyrics?|audio|video|가사|뮤직비디오)[^)\]】]*[)\]】]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  const t = clean(title);
  const dash = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t);
  if (dash) return { artist: dash[1]!.trim(), title: dash[2]!.trim() };
  const ch = channel?.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim() || null;
  return { title: t || title, artist: ch };
}

const OEMBED: Record<Provider, (url: string) => string> = {
  youtube: (url) => `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`,
  spotify: (url) => `https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`
};

export async function lookupMusicLink(raw: string, fetchImpl: typeof fetch = fetch): Promise<LookupTrackLinkResponse> {
  const { provider, url } = parseMusicLink(raw);
  let res: Response;
  try {
    res = await fetchImpl(OEMBED[provider](url), { signal: AbortSignal.timeout(8000), redirect: 'error', headers: { accept: 'application/json' } });
  } catch {
    throw new LinkInfoError('링크 정보를 가져오지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  if (res.status === 404 || res.status === 401 || res.status === 403 || res.status === 400) {
    throw new LinkInfoError('공개되지 않았거나 없는 곡이에요.');
  }
  if (!res.ok) throw new LinkInfoError('링크 정보를 가져오지 못했어요. 잠시 후 다시 시도해 주세요.');
  const data = (await res.json().catch(() => null)) as { title?: unknown; author_name?: unknown } | null;
  const title = typeof data?.title === 'string' ? data.title.slice(0, 300) : '';
  if (!title) throw new LinkInfoError('곡 정보를 읽지 못했어요.');
  const author = typeof data?.author_name === 'string' ? data.author_name.slice(0, 200) : null;
  const parsed = provider === 'youtube' ? splitYoutubeTitle(title, author) : { title, artist: author };
  return { provider, sourceUrl: url, title: parsed.title.slice(0, 200), artist: parsed.artist?.slice(0, 200) ?? null };
}
