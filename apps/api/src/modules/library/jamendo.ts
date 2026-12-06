// 무료 음원 라이브러리: Jamendo (독립 음악가들의 CC 라이선스 곡) 공식 API v3.0
// - 키(JAMENDO_CLIENT_ID)는 https://devportal.jamendo.com 에서 무료로 발급. 없으면 이 기능은 꺼진다
// - 다운로드가 허용된 곡만, 변형 금지(ND) 라이선스는 영상에 입힐 수 없어서 제외한다
// - 가져올 때 곡 정보를 서버가 다시 조회해 다운로드 주소를 얻는다 (브라우저가 보낸 주소는 쓰지 않는다)
// - 참고: Jamendo API 는 비상업 용도 무료. 서비스를 상업적으로 운영하려면 Jamendo 와 별도 계약이 필요하다

import type { LibraryTrack, TrackRights } from '@outpaly/shared';

export class LibraryError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message);
  }
}

const API = 'https://api.jamendo.com/v3.0/tracks/';
const PAGE_SIZE = 20;

export const jamendoClientId = () => process.env.JAMENDO_CLIENT_ID?.trim() || null;

interface JamendoTrack {
  id: string;
  name: string;
  duration: number;
  artist_name: string;
  image?: string;
  audio: string;
  audiodownload?: string;
  audiodownload_allowed?: boolean;
  license_ccurl: string;
  shareurl: string;
}

/** CC 라이선스 주소 → 우리 권리 값과 이름. 변형 금지(ND)·모르는 라이선스는 null */
export function licenseFromUrl(url: string): { rights: TrackRights; name: string } | null {
  if (/\/publicdomain\/zero\//i.test(url)) return { rights: 'CC0', name: 'CC0' };
  const m = /\/licenses\/(by(?:-nc)?(?:-sa|-nd)?)\/(\d(?:\.\d)?)/i.exec(url);
  if (!m) return null;
  const kind = m[1]!.toLowerCase();
  if (kind.includes('nd')) return null;
  const name = `CC ${kind.toUpperCase()} ${m[2]}`;
  if (kind.includes('nc')) return { rights: 'CC_BY_NC', name };
  if (kind === 'by-sa') return { rights: 'CC_BY_SA', name };
  return { rights: 'CC_BY', name };
}

const httpsOrNull = (s: string | undefined) => (s && /^https:\/\//i.test(s) ? s : null);

function toLibraryTrack(t: JamendoTrack): LibraryTrack | null {
  const lic = licenseFromUrl(t.license_ccurl ?? '');
  if (!lic || !t.audiodownload_allowed) return null;
  const preview = httpsOrNull(t.audio);
  const share = httpsOrNull(t.shareurl);
  if (!preview || !share) return null;
  return {
    id: String(t.id),
    title: String(t.name).slice(0, 200),
    artist: String(t.artist_name).slice(0, 200),
    duration: Number(t.duration) || 0,
    rights: lic.rights,
    licenseName: lic.name,
    licenseUrl: t.license_ccurl.replace(/^http:/, 'https:'),
    shareUrl: share,
    imageUrl: httpsOrNull(t.image),
    previewUrl: preview
  };
}

async function call(params: Record<string, string>, fetchImpl: typeof fetch): Promise<{ results: JamendoTrack[]; hasMore: boolean }> {
  const clientId = jamendoClientId();
  if (!clientId) {
    throw new LibraryError(503, 'LIBRARY_NOT_CONFIGURED', '무료 음원 검색이 아직 설정되지 않았어요. 서버에 JAMENDO_CLIENT_ID 를 넣어 주세요.');
  }
  const qs = new URLSearchParams({ client_id: clientId, format: 'json', audioformat: 'mp32', ...params });
  let res: Response;
  try {
    res = await fetchImpl(`${API}?${qs}`, { signal: AbortSignal.timeout(10_000), headers: { accept: 'application/json' } });
  } catch {
    throw new LibraryError(502, 'LIBRARY_UNAVAILABLE', '음원 라이브러리에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  const body = (await res.json().catch(() => null)) as {
    headers?: { status?: string; code?: number; next?: string };
    results?: JamendoTrack[];
  } | null;
  if (!res.ok || body?.headers?.status !== 'success' || !Array.isArray(body.results)) {
    throw new LibraryError(502, 'LIBRARY_UNAVAILABLE', '음원 라이브러리에서 결과를 받지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  return { results: body.results, hasMore: Boolean(body.headers.next) };
}

/** 검색 (검색어가 없으면 이번 주 인기곡) */
export async function searchLibrary(q: string, page: number, fetchImpl: typeof fetch = fetch) {
  const params: Record<string, string> = {
    limit: String(PAGE_SIZE),
    offset: String((page - 1) * PAGE_SIZE),
    audiodlformat: 'mp32',
    ccnd: 'false'
  };
  if (q) params.search = q;
  else params.order = 'popularity_week';
  const { results, hasMore } = await call(params, fetchImpl);
  return { tracks: results.map(toLibraryTrack).filter((t): t is LibraryTrack => t !== null), hasMore };
}

/** 가져오기용: 곡 정보 + 다운로드 주소 (Jamendo 주소만 허용) */
export async function libraryTrackForImport(id: string, fetchImpl: typeof fetch = fetch) {
  const { results } = await call({ id, audiodlformat: 'mp32' }, fetchImpl);
  const raw = results[0];
  const track = raw ? toLibraryTrack(raw) : null;
  if (!raw || !track) throw new LibraryError(404, 'LIBRARY_TRACK_NOT_FOUND', '가져올 수 없는 곡이에요. 다운로드가 막혔거나 라이선스가 맞지 않아요.');
  let download: URL;
  try {
    download = new URL(raw.audiodownload ?? '');
  } catch {
    throw new LibraryError(404, 'LIBRARY_TRACK_NOT_FOUND', '이 곡은 다운로드 주소가 없어요.');
  }
  if (download.protocol !== 'https:' || !/(^|\.)jamendo\.com$/i.test(download.hostname)) {
    throw new LibraryError(502, 'LIBRARY_UNAVAILABLE', '다운로드 주소가 올바르지 않아요.');
  }
  return { track, download };
}

/** 출처 표시 문구 (CC BY 표기: 제목·저작자·라이선스) */
export const libraryCredit = (t: LibraryTrack) => `"${t.title}" by ${t.artist} (Jamendo) — ${t.licenseName}: ${t.licenseUrl}`.slice(0, 300);
