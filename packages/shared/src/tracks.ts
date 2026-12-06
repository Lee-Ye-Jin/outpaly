// 음원(tracks)과 프로젝트 안의 곡(project_tracks) 타입과 입력 검증

import { z } from 'zod';
import { BackgroundSettings, MAX_TRACKS_LYRICS, type ProjectKind, type ProjectTrackDoc } from './project-doc.ts';

export const MAX_TRACK_BYTES = 100 * 1024 * 1024; // 곡당 100MB
export const MAX_TRACKS_PER_PROJECT = 50;
/** 프로젝트 종류별 최대 곡 수 (가사 영상은 한 곡) */
export const maxTracksFor = (kind: ProjectKind) => (kind === 'lyrics' ? MAX_TRACKS_LYRICS : MAX_TRACKS_PER_PROJECT);
export const ACCEPTED_AUDIO = {
  'audio/mpeg': ['.mp3'],
  'audio/wav': ['.wav'],
  'audio/x-wav': ['.wav'],
  'audio/wave': ['.wav']
} as const;
export type AcceptedAudioMime = keyof typeof ACCEPTED_AUDIO;
export const ACCEPTED_AUDIO_MIMES = Object.keys(ACCEPTED_AUDIO) as AcceptedAudioMime[];
/** <input accept> 용 */
export const AUDIO_ACCEPT_ATTR = '.mp3,.wav,audio/mpeg,audio/wav';

const uuid = z.uuid({ error: 'id 형식이 올바르지 않아요.' });

// ---------- 업로드 ----------

export const RequestTrackUploadInput = z.object({
  filename: z.string().trim().min(1).max(255),
  /** 브라우저가 알려준 형식. 실제 형식은 업로드 후 서버가 파일 내용으로 다시 확인한다 */
  mimeType: z.enum(ACCEPTED_AUDIO_MIMES as [AcceptedAudioMime, ...AcceptedAudioMime[]], {
    error: 'MP3 또는 WAV 파일만 올릴 수 있어요.'
  }),
  sizeBytes: z
    .number()
    .int()
    .positive({ error: '빈 파일은 올릴 수 없어요.' })
    .max(MAX_TRACK_BYTES, { error: `파일이 너무 커요. 곡당 최대 ${MAX_TRACK_BYTES / 1024 / 1024}MB 예요.` })
});
export type RequestTrackUploadInput = z.input<typeof RequestTrackUploadInput>;

export interface UploadTarget {
  /** 이 키로 complete 를 호출한다 */
  key: string;
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: string;
}

export const CompleteTrackUploadInput = z.object({
  key: z.string().min(1).max(500),
  /** 원래 파일 이름. 태그에 제목이 없으면 이것으로 제목을 만든다 */
  filename: z.string().trim().min(1).max(255)
});
export type CompleteTrackUploadInput = z.input<typeof CompleteTrackUploadInput>;

/** 링크로 가져오기: MP3·WAV 파일을 바로 받는 링크 (Google Drive·Dropbox 공유 링크도 됨) */
export const ImportTrackUrlInput = z.object({
  url: z.string({ error: '링크를 입력해 주세요.' }).trim().min(1, { error: '링크를 입력해 주세요.' }).max(2000, { error: '링크가 너무 길어요.' })
});
export type ImportTrackUrlInput = z.input<typeof ImportTrackUrlInput>;

// ---------- 사용 권리·출처 ----------
// 음원을 영상에 쓸 권리를 사용자가 표시해 두는 기록 (법적 판단이 아니라 실수를 줄이는 확인용).
// 유튜브·스포티파이 등 링크는 "원곡 링크"로만 기록하고, 음원을 받아오는 데는 쓰지 않는다.

export const TRACK_RIGHTS = ['UNKNOWN', 'OWN', 'LICENSED', 'CC0', 'CC_BY', 'CC_BY_SA', 'CC_BY_NC'] as const;
export const TrackRights = z.enum(TRACK_RIGHTS);
export type TrackRights = z.infer<typeof TrackRights>;

export const TRACK_RIGHTS_LABEL: Record<TrackRights, string> = {
  UNKNOWN: '확인 안 함',
  OWN: '직접 만든 곡 / 권리 보유',
  LICENSED: '사용 허락·라이선스 구매',
  CC0: 'CC0 (출처 표시 없이 사용)',
  CC_BY: 'CC BY (출처 표시)',
  CC_BY_SA: 'CC BY-SA (출처 표시·같은 조건)',
  CC_BY_NC: 'CC BY-NC (비상업적 이용만)'
};
/** 짧은 표시 (목록 배지) */
export const TRACK_RIGHTS_BADGE: Record<TrackRights, string> = {
  UNKNOWN: '권리 확인 필요',
  OWN: '권리 보유',
  LICENSED: '라이선스',
  CC0: 'CC0',
  CC_BY: 'CC BY',
  CC_BY_SA: 'CC BY-SA',
  CC_BY_NC: 'CC BY-NC'
};
/** 출처 표시가 필요한 권리 (영상 설명란에 출처를 적어야 한다) */
export const needsCredit = (r: TrackRights) => r === 'CC_BY' || r === 'CC_BY_SA' || r === 'CC_BY_NC';
/** 영상을 만들기 전에 알려 줄 것: unknown = 권리 미확인, nonCommercial = 수익 창출 채널에 쓰면 안 됨 */
export function rightsWarnings(tracks: Pick<TrackDto, 'rights'>[]) {
  return {
    unknown: tracks.filter((t) => t.rights === 'UNKNOWN').length,
    nonCommercial: tracks.filter((t) => t.rights === 'CC_BY_NC').length
  };
}
const CC_NAME: Partial<Record<TrackRights, string>> = { CC_BY: 'CC BY', CC_BY_SA: 'CC BY-SA', CC_BY_NC: 'CC BY-NC' };
/** 유튜브 설명란에 붙여 넣을 출처 표시. 표시할 곡이 없으면 빈 문자열 */
export function creditsText(tracks: Pick<TrackDto, 'title' | 'artist' | 'rights' | 'sourceUrl' | 'credit'>[]): string {
  const seen = new Set<string>();
  const blocks: string[] = [];
  for (const t of tracks) {
    if (!needsCredit(t.rights) && !t.credit) continue;
    const head = t.artist ? `${t.title} - ${t.artist}` : t.title;
    const block = [
      `♪ ${head}`,
      t.credit || null,
      CC_NAME[t.rights] ? `License: ${CC_NAME[t.rights]}` : null,
      t.sourceUrl ? `Source: ${t.sourceUrl}` : null
    ]
      .filter(Boolean)
      .join('\n');
    if (seen.has(block)) continue;
    seen.add(block);
    blocks.push(block);
  }
  return blocks.join('\n\n');
}

const optionalLongText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, { error: `${label}은(는) ${max}자 이하로 입력해 주세요.` })
    .nullable()
    .transform((v) => (v ? v : null));
const httpUrl = z
  .string()
  .trim()
  .max(500, { error: '링크가 너무 길어요.' })
  .refine((v) => v === '' || /^https?:\/\/\S+$/i.test(v), { error: 'http(s):// 로 시작하는 링크를 입력해 주세요.' })
  .nullable()
  .transform((v) => (v ? v : null));

/** 원곡 링크에서 곡 정보 채우기 (유튜브·스포티파이 공개 정보: 제목·채널). 음원은 받지 않는다 */
export const LookupTrackLinkInput = z.object({
  url: z.string({ error: '링크를 입력해 주세요.' }).trim().min(1, { error: '링크를 입력해 주세요.' }).max(500, { error: '링크가 너무 길어요.' })
});
export type LookupTrackLinkInput = z.input<typeof LookupTrackLinkInput>;
export interface LookupTrackLinkResponse {
  provider: 'youtube' | 'spotify';
  title: string;
  artist: string | null;
  /** 정리된 원곡 링크 */
  sourceUrl: string;
}

/** 내 음악에서 곡 이름 바꾸기. 프로젝트 곡의 displayTitle 은 건드리지 않고 원본 음원의 제목/아티스트만 바꾼다 */
export const UpdateTrackInput = z.object({
  title: z.string({ error: '제목을 입력해 주세요.' }).trim().min(1, { error: '제목을 입력해 주세요.' }).max(200, { error: '제목은 200자 이하로 입력해 주세요.' }),
  /** 빈 값·null = 아티스트 없음 */
  artist: z
    .string()
    .trim()
    .max(200, { error: '아티스트는 200자 이하로 입력해 주세요.' })
    .nullable()
    .transform((v) => (v ? v : null)),
  /** 아래는 보내지 않으면 그대로 둔다 */
  rights: TrackRights.optional(),
  sourceUrl: httpUrl.optional(),
  credit: optionalLongText(300, '출처 표시 문구').optional()
});
export type UpdateTrackInput = z.input<typeof UpdateTrackInput>;

// ---------- 응답 ----------

export interface TrackDto {
  id: string;
  title: string;
  artist: string | null;
  /** 초 */
  duration: number;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  rights: TrackRights;
  sourceUrl: string | null;
  credit: string | null;
}

export interface ProjectTrackDto {
  id: string;
  trackId: string;
  sortOrder: number;
  /** null = 원본 음원의 제목/아티스트를 쓴다 */
  displayTitle: string | null;
  displayArtist: string | null;
  trimStart: number;
  trimEnd: number | null;
  gain: number;
  gapAfter: number;
  /** 이 곡만의 배경. null = 프로젝트 배경 */
  background: BackgroundSettings | null;
  track: TrackDto;
}

export interface TrackListResponse {
  tracks: TrackDto[];
}
export interface TrackResponse {
  track: TrackDto;
}
export interface ProjectTracksResponse {
  tracks: ProjectTrackDto[];
}

// ---------- 프로젝트 곡 편집 ----------

export const AddProjectTracksInput = z.object({
  trackIds: z.array(uuid).min(1).max(MAX_TRACKS_PER_PROJECT)
});
export type AddProjectTracksInput = z.input<typeof AddProjectTracksInput>;

export const ReorderProjectTracksInput = z.object({
  /** project_tracks.id 를 새 순서대로. 현재 곡 전체를 빠짐없이 보내야 한다 */
  order: z.array(uuid).max(MAX_TRACKS_PER_PROJECT)
});
export type ReorderProjectTracksInput = z.input<typeof ReorderProjectTracksInput>;

const optionalText = z
  .string()
  .trim()
  .max(200, { error: '200자 이하로 입력해 주세요.' })
  .nullable()
  .transform((v) => (v ? v : null));

export const UpdateProjectTrackInput = z
  .object({
    displayTitle: optionalText.optional(),
    displayArtist: optionalText.optional(),
    trimStart: z.number().min(0, { error: '시작은 0초 이상이어야 해요.' }).optional(),
    trimEnd: z.number().positive().nullable().optional(),
    gain: z.number().min(-12).max(6).optional(),
    gapAfter: z.number().min(0).max(10).optional(),
    /** null 을 보내면 곡 배경을 지우고 프로젝트 배경으로 */
    background: BackgroundSettings.nullable().optional()
  })
  .refine((v) => Object.keys(v).length > 0, { error: '변경할 내용이 없어요.' });
export type UpdateProjectTrackInput = z.input<typeof UpdateProjectTrackInput>;

/** 구간을 자를 때 남겨야 하는 최소 길이 (초) */
export const MIN_TRIMMED_SECONDS = 1;

/** DTO → 미리보기·렌더러가 쓰는 ProjectTrackDoc */
export function toProjectTrackDoc(pt: ProjectTrackDto): ProjectTrackDoc {
  return {
    id: pt.id,
    trackId: pt.trackId,
    displayTitle: pt.displayTitle ?? pt.track.title,
    displayArtist: pt.displayArtist ?? pt.track.artist ?? '',
    sourceDuration: pt.track.duration,
    trimStart: pt.trimStart,
    trimEnd: pt.trimEnd,
    gain: pt.gain,
    gapAfter: pt.gapAfter,
    background: pt.background
  };
}

/** 파일 이름에서 제목 만들기: "01 - Artist - Title.mp3" → "Artist - Title" */
export function titleFromFilename(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '').replace(/^\d{1,3}[\s._-]+/, '').replace(/_/g, ' ').trim();
  return (base || filename).slice(0, 200);
}

// ---------- 무료 음원 라이브러리 (Jamendo, CC 라이선스) ----------
// 공식 API 로 검색하고, 다운로드가 허용된 곡만 내 음악에 가져온다. 변형 금지(ND) 곡은 영상에 입힐 수 없어서 빼고 보여 준다.

export const LibrarySearchInput = z.object({
  q: z.string().trim().max(100, { error: '검색어가 너무 길어요.' }).default(''),
  page: z.coerce.number().int().min(1).max(20).default(1)
});
export type LibrarySearchInput = z.input<typeof LibrarySearchInput>;

export interface LibraryTrack {
  /** 라이브러리의 곡 id */
  id: string;
  title: string;
  artist: string;
  /** 초 */
  duration: number;
  rights: TrackRights;
  /** 예: CC BY-SA 3.0 */
  licenseName: string;
  licenseUrl: string;
  /** 곡 페이지 (출처) */
  shareUrl: string;
  imageUrl: string | null;
  /** 미리 듣기 (브라우저가 라이브러리에서 직접 재생) */
  previewUrl: string;
}
export interface LibrarySearchResponse {
  tracks: LibraryTrack[];
  hasMore: boolean;
}

export const ImportLibraryTrackInput = z.object({
  id: z.string({ error: '곡을 골라 주세요.' }).regex(/^\d{1,12}$/, { error: '곡 id 형식이 올바르지 않아요.' })
});
export type ImportLibraryTrackInput = z.input<typeof ImportLibraryTrackInput>;
