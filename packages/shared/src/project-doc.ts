// ProjectDoc: 편집기·미리보기·렌더러가 함께 쓰는 데이터 계약 (기획안 "Project JSON 초안")
// 좌표와 크기는 기준 화면(가로 1920x1080, 세로 1080x1920) 기준. 위치는 대부분 화면 비율(0~1). 시간은 초 단위.

import { z } from 'zod';
import { FONT_IDS, type FontId as FontIdType } from './fonts.ts';

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** 서버에 있는 글꼴만 고를 수 있다 (미리보기와 렌더 결과를 맞추기 위해). 목록은 fonts.ts */
export const FontId = z.enum(FONT_IDS);
export type FontId = FontIdType;

/** 고를 수 있는 출력 크기: 가로(유튜브) 1080p·720p, 세로(쇼츠·릴스) 1080p·720p */
export const OUTPUT_SIZES = [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
  { width: 1080, height: 1920 },
  { width: 720, height: 1280 }
] as const;

export const OutputSettings = z
  .object({
    width: z.union([z.literal(1920), z.literal(1280), z.literal(1080), z.literal(720)]),
    height: z.union([z.literal(1080), z.literal(720), z.literal(1920), z.literal(1280)]),
    fps: z.literal(30)
  })
  .refine((o) => OUTPUT_SIZES.some((x) => x.width === o.width && x.height === o.height), { error: '지원하지 않는 출력 크기예요.' });
export type OutputSettings = z.infer<typeof OutputSettings>;

export type Orientation = 'landscape' | 'portrait';
export const orientationOf = (o: { width: number; height: number }): Orientation => (o.height > o.width ? 'portrait' : 'landscape');

/** 좌표의 기준 화면. 가로 1920x1080, 세로 1080x1920 (해상도가 720p 여도 같은 기준으로 그리고 줄인다) */
export function baseFrame(o: { width: number; height: number }): { width: number; height: number } {
  return orientationOf(o) === 'portrait' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
}

// Phase 5 에서 추가한 칸은 .default() 를 둔다: 그 전에 저장된 프로젝트도 그대로 열려야 하기 때문
export const BackgroundSettings = z.object({
  /** 배경 이미지 (assets.id). null 이면 단색 */
  assetId: z.string().uuid().nullable(),
  /** 배경 영상 (assets.id, 반복 재생). 있으면 이미지보다 먼저. 맞추기·확대·위치·흐리게·어둡게는 영상에도 똑같이 */
  videoAssetId: z.string().uuid().nullable().default(null),
  /** cover: 화면을 꽉 채움(가장자리가 잘림), contain: 이미지 전체가 보임(남는 곳은 color) */
  fit: z.enum(['cover', 'contain']),
  color: hexColor,
  dim: z.number().min(0).max(0.8),
  /** 흐리게 (1920x1080 기준 px). 브라우저·서버 모두 canvas filter blur() 로 그린다 */
  blur: z.number().min(0).max(60),
  /** 확대 (1 = 맞춤 크기) */
  zoom: z.number().min(1).max(3).default(1),
  /** 이미지가 화면보다 클 때 보일 위치. 0 = 왼쪽/위, 0.5 = 가운데, 1 = 오른쪽/아래 */
  focusX: z.number().min(0).max(1).default(0.5),
  focusY: z.number().min(0).max(1).default(0.5)
});
export type BackgroundSettings = z.infer<typeof BackgroundSettings>;

export const TextAlign = z.enum(['left', 'center', 'right']);
export type TextAlign = z.infer<typeof TextAlign>;

export const TitleLayer = z.object({
  visible: z.boolean(),
  text: z.string().max(120),
  subtitle: z.string().max(200),
  font: FontId,
  size: z.number().min(24).max(200),
  color: hexColor,
  position: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
  /** 글자 그림자 (밝은 배경 위에서도 읽히게). 예전 프로젝트에는 없으므로 기본 false (모양이 갑자기 바뀌지 않게) */
  shadow: z.boolean().default(false),
  /** position.x 를 어디에 맞출지: left = 왼쪽 끝, center = 가운데, right = 오른쪽 끝 */
  align: TextAlign.default('left'),
  /** 부제 크기 (1920x1080 기준 px). 기본값 30.72 = 예전 고정값(1.6cqw) */
  subtitleSize: z.number().min(12).max(100).default(30.72)
});

export const TracklistLayer = z.object({
  visible: z.boolean(),
  /** 기본 배치. box 가 null 일 때 이 위치에 놓는다 */
  position: z.enum(['left', 'right', 'bottom']),
  highlightCurrent: z.boolean(),
  showTimestamps: z.boolean(),
  font: FontId,
  size: z.number().min(14).max(64),
  color: hexColor,
  shadow: z.boolean().default(false),
  /** 직접 배치 (미리보기에서 끌어 옮긴 위치). null 이면 position 의 기본 배치. x·y·width 는 화면 비율(0~1) */
  box: z
    .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().min(0.1).max(1) })
    .nullable()
    .default(null),
  /** 열 개수. null 이면 기본 배치에 따라 (아래 = 2열, 나머지 = 1열) */
  columns: z.number().int().min(1).max(3).nullable().default(null),
  /** 줄 간격 배율 */
  lineSpacing: z.number().min(0.6).max(2.5).default(1),
  /** 각 줄을 칸 안에서 어디에 맞출지 */
  align: TextAlign.default('left')
});

/** 진행 막대와 시간. 막대 바탕·전체 시간은 Canvas 가, 차오르는 막대·지난 시간은 렌더러의 FFmpeg 필터가 그린다 */
export const ProgressLayer = z.object({
  visible: z.boolean(),
  showTime: z.boolean(),
  /** 막대 칸. x·width 는 화면 비율, y 는 막대의 세로 가운데 (화면 비율) */
  box: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().min(0.1).max(1) }),
  /** 막대 두께 (기준 화면 px) */
  thickness: z.number().min(2).max(30),
  /** 차오르는 막대 색 (바탕은 같은 색을 흐리게) */
  color: hexColor,
  timeColor: hexColor,
  timeSize: z.number().min(14).max(64),
  font: FontId,
  shadow: z.boolean()
});
export type ProgressLayer = z.infer<typeof ProgressLayer>;

export function defaultProgressLayer(): ProgressLayer {
  return {
    visible: false,
    showTime: true,
    box: { x: 0.05, y: 0.94, width: 0.9 },
    thickness: 6,
    color: '#FFFFFF',
    timeColor: '#FFFFFF',
    timeSize: 26,
    font: 'noto-sans-kr',
    shadow: true
  };
}

/** 오디오 비주얼라이저. MP4 는 FFmpeg(showfreqs/showwaves)가, 미리보기는 브라우저 Web Audio 가 그린다 (모양이 비슷하게) */
export const VisualizerLayer = z.object({
  visible: z.boolean(),
  /** bars = 주파수 막대, wave = 파형 */
  style: z.enum(['bars', 'wave']),
  /** 칸 (왼쪽 위 x·y, 너비·높이 모두 화면 비율) */
  box: z.object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().min(0.05).max(1),
    height: z.number().min(0.03).max(1)
  }),
  color: hexColor,
  opacity: z.number().min(0.1).max(1)
});
export type VisualizerLayer = z.infer<typeof VisualizerLayer>;

export function defaultVisualizerLayer(): VisualizerLayer {
  return { visible: false, style: 'bars', box: { x: 0.05, y: 0.7, width: 0.9, height: 0.16 }, color: '#FFFFFF', opacity: 0.8 };
}

export const SongTransition = z.object({ video: z.number().min(0).max(2), audio: z.number().min(0).max(5) });
export type SongTransition = z.infer<typeof SongTransition>;

/** playlist: 여러 곡 + 트랙리스트, lyrics: 한 곡 + 가사 (만든 뒤에는 바꿀 수 없다) */
export const ProjectKind = z.enum(['playlist', 'lyrics']);
export type ProjectKind = z.infer<typeof ProjectKind>;

/** DB 의 settings(JSON) 에서 종류만 읽는다. 없거나 이상하면 플레이리스트 */
export function projectKindOf(settings: unknown): ProjectKind {
  return (settings as { kind?: unknown } | null)?.kind === 'lyrics' ? 'lyrics' : 'playlist';
}

/** 가사 영상에 넣을 수 있는 곡 수 */
export const MAX_TRACKS_LYRICS = 1;
export const MAX_LYRIC_LINES = 500;

/** 가사 한 줄. time 은 원곡 기준 초 (.lrc 와 같은 기준, 구간을 잘라도 그대로). null = 아직 싱크 안 맞춤 */
export const LyricLine = z.object({
  time: z.number().min(0).max(36_000).nullable(),
  text: z.string().max(200),
  /** 발음 (원문 바로 아래, 예: 真面目に → 마지메니). 없으면 빈 문자열 */
  pronunciation: z.string().max(200).default(''),
  /** 번역 (맨 아래 작은 글자). 없으면 빈 문자열 */
  translation: z.string().max(200).default(''),
  /** 이 줄부터 바꿀 배경 (가사 영상 구간별 배경, 뮤비처럼). 없으면 앞 구간 배경을 이어 쓴다. 시간이 없는 줄에서는 쓰지 않는다 */
  background: BackgroundSettings.nullable().optional()
});
export type LyricLine = z.infer<typeof LyricLine>;

/** 가사 발음 자동 생성 요청: 가사 줄 원문들 (최대 500줄) */
export const PRONOUNCE_LANGS = ['ja', 'zh'] as const;
export type PronounceLang = (typeof PRONOUNCE_LANGS)[number];
export const PRONOUNCE_LANG_LABEL: Record<PronounceLang, string> = { ja: '일본어', zh: '중국어' };
/** lang: auto = 가사 전체를 보고 고른다 (가나가 있으면 일본어, 한자만 있으면 중국어) */
export const PronounceLyricsInput = z.object({
  texts: z.array(z.string().max(200)).min(1).max(MAX_LYRIC_LINES),
  lang: z.enum(['auto', ...PRONOUNCE_LANGS]).default('auto')
});
export type PronounceLyricsInput = z.input<typeof PronounceLyricsInput>;
export interface PronounceLyricsResponse {
  /** texts 와 같은 순서. 그 언어가 없는 줄은 빈 문자열 */
  pronunciations: string[];
  /** 실제로 쓴 언어. 일본어·중국어가 없으면 null */
  lang: PronounceLang | null;
}

export const LyricsTransition = z.enum(['none', 'fade', 'slide']);
export type LyricsTransition = z.infer<typeof LyricsTransition>;

export const LyricsLayer = z.object({
  visible: z.boolean(),
  lines: z.array(LyricLine).max(MAX_LYRIC_LINES),
  font: FontId,
  /** 지금 줄 글자 크기 (1920x1080 기준 px). 앞뒤 줄은 0.8배 */
  size: z.number().min(20).max(140),
  color: hexColor,
  /** 지금 부르는 줄 색 */
  highlightColor: hexColor,
  shadow: z.boolean(),
  align: TextAlign,
  /** 가사 칸. x·width 는 화면 비율, y 는 지금 줄의 세로 가운데 (화면 비율) */
  box: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().min(0.1).max(1) }),
  /** 지금 줄 앞뒤로 흐리게 보여 줄 줄 수 */
  contextLines: z.number().int().min(0).max(3),
  lineSpacing: z.number().min(0.6).max(2.5),
  /** 줄이 바뀔 때: none = 바로, fade = 흐려졌다 나타남, slide = 위로 밀려 올라감 */
  transition: LyricsTransition.default('slide'),
  /** 번역 줄 보이기 (번역을 넣은 줄만) */
  showTranslation: z.boolean().default(true),
  /** 발음 줄 보이기 (발음을 넣은 줄만) */
  showPronunciation: z.boolean().default(true),
  /** 발음 글자 색 (지금 줄). 앞뒤 줄은 같은 색을 흐리게 */
  pronunciationColor: hexColor.default('#FFE066'),
  /** 발음·번역 줄 크기 (원문 대비 배율) */
  subScale: z.number().min(0.4).max(1).default(0.7),
  /** 가사 뒤 반투명 판: none = 없음, current = 지금 묶음만, all = 묶음마다 (지금 묶음은 더 밝게) */
  panel: z.enum(['none', 'current', 'all']).default('none'),
  /** 전환 시간 (초) */
  transitionDuration: z.number().min(0.1).max(1.5).default(0.4)
});
export type LyricsLayer = z.infer<typeof LyricsLayer>;

export const AlbumArtLayer = z.object({
  visible: z.boolean(),
  /** 앨범아트 이미지 (assets.id). null = 배경 이미지와 같은 이미지 */
  assetId: z.string().uuid().nullable(),
  shape: z.enum(['square', 'rounded', 'circle']),
  /** 한 변 길이 (화면 높이 비율) */
  size: z.number().min(0.1).max(0.9),
  /** 가운데 위치 (화면 비율) */
  position: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
  shadow: z.boolean()
});
export type AlbumArtLayer = z.infer<typeof AlbumArtLayer>;

export function defaultLyricsLayer(): LyricsLayer {
  return {
    visible: true,
    lines: [],
    font: 'noto-sans-kr',
    size: 56,
    color: '#FFFFFF',
    highlightColor: '#FFFFFF',
    shadow: true,
    align: 'left',
    box: { x: 0.5, y: 0.5, width: 0.44 },
    contextLines: 1,
    lineSpacing: 1,
    transition: 'slide',
    transitionDuration: 0.4,
    showTranslation: true,
    showPronunciation: true,
    pronunciationColor: '#FFE066',
    subScale: 0.7,
    panel: 'none'
  };
}

export function defaultAlbumArtLayer(): AlbumArtLayer {
  return { visible: true, assetId: null, shape: 'rounded', size: 0.5, position: { x: 0.27, y: 0.45 }, shadow: true };
}

/** projects.settings(JSONB) 에 저장되는 부분. 곡 목록은 project_tracks 테이블에 따로 저장한다. */
export const ProjectSettings = z.object({
  version: z.literal(1),
  /** 가사 영상 이전에 만든 프로젝트는 모두 플레이리스트 */
  kind: ProjectKind.default('playlist'),
  output: OutputSettings,
  background: BackgroundSettings,
  titleLayer: TitleLayer,
  tracklistLayer: TracklistLayer,
  /** 플레이리스트 곡 사이: video = 화면 크로스페이드(초), audio = 곡 끝 페이드아웃·시작 페이드인(초). 예전 프로젝트는 둘 다 0 */
  songTransition: SongTransition.default({ video: 0, audio: 0 }),
  progressLayer: ProgressLayer.default(defaultProgressLayer),
  visualizerLayer: VisualizerLayer.default(defaultVisualizerLayer),
  /** 가사 영상에서만 그린다 */
  lyricsLayer: LyricsLayer.default(defaultLyricsLayer),
  albumArtLayer: AlbumArtLayer.default(defaultAlbumArtLayer)
});
export type ProjectSettings = z.infer<typeof ProjectSettings>;

export const ProjectTrackDoc = z.object({
  id: z.string(),
  trackId: z.string(),
  displayTitle: z.string().max(200),
  displayArtist: z.string().max(200),
  /** 원본 음원 길이 (tracks.duration) */
  sourceDuration: z.number().positive(),
  trimStart: z.number().min(0),
  /** null = 끝까지 */
  trimEnd: z.number().positive().nullable(),
  gain: z.number().min(-12).max(6),
  gapAfter: z.number().min(0).max(10),
  /** 이 곡만의 배경. 없으면(null) 프로젝트 배경 */
  background: BackgroundSettings.nullable().default(null)
});
export type ProjectTrackDoc = z.infer<typeof ProjectTrackDoc>;

type BackgroundDoc = {
  kind?: ProjectKind;
  background: ProjectSettings['background'];
  tracks: readonly { background?: ProjectSettings['background'] | null }[];
  lyricsLayer?: { lines: readonly { time: number | null; background?: ProjectSettings['background'] | null }[] };
};

/**
 * 가사 영상: index 번째 줄이 보일 때의 배경 줄 번호. 그 줄까지(목록 순서) 시간이 있고 배경을 바꾼 마지막 줄.
 * 없으면 -1 (프로젝트 배경)
 */
export function lyricsBackgroundLine(doc: BackgroundDoc, index: number): number {
  const lines = doc.lyricsLayer?.lines ?? [];
  for (let i = Math.min(index, lines.length - 1); i >= 0; i--) {
    const l = lines[i]!;
    if (l.background && l.time !== null) return i;
  }
  return -1;
}

/**
 * i 번째 곡 화면에 실제로 쓸 배경 (곡 배경 → 프로젝트 배경). 범위 밖이면 프로젝트 배경.
 * 가사 영상은 index 가 지금 줄 번호: 그 줄까지 바꾼 배경(구간별 배경) → 프로젝트 배경
 */
export function effectiveBackground(doc: BackgroundDoc, index: number) {
  if (doc.kind === 'lyrics') {
    const at = lyricsBackgroundLine(doc, index);
    return at >= 0 ? doc.lyricsLayer!.lines[at]!.background! : doc.background;
  }
  return doc.tracks[index]?.background ?? doc.background;
}

/** 앨범아트로 그릴 이미지 id (따로 고르지 않았으면 배경 이미지) */
export function albumArtAssetId(doc: { background: ProjectSettings['background']; albumArtLayer: AlbumArtLayer }): string | null {
  return doc.albumArtLayer.assetId ?? doc.background.assetId;
}

/** 곡별 배경(플레이리스트) 또는 구간별 배경(가사 영상) 전부 */
function sectionBackgrounds(doc: BackgroundDoc): ProjectSettings['background'][] {
  const list = doc.kind === 'lyrics' ? (doc.lyricsLayer?.lines ?? []).map((l) => l.background) : doc.tracks.map((t) => t.background);
  return list.filter((b): b is ProjectSettings['background'] => !!b);
}

/** 이 문서가 쓰는 배경 영상 id 전부 (프로젝트 + 곡별·구간별) */
export function videoAssetIds(doc: BackgroundDoc): string[] {
  const ids = [doc.background.videoAssetId, ...sectionBackgrounds(doc).map((b) => b.videoAssetId)];
  return [...new Set(ids.filter((v): v is string => typeof v === 'string'))];
}

/** 이 문서가 그리는 이미지 id 전부 (프로젝트 배경 + 곡별 배경 + 가사 영상의 앨범아트) */
export function imageAssetIds(doc: BackgroundDoc & { albumArtLayer?: AlbumArtLayer }): string[] {
  const ids = [doc.background.assetId];
  if (doc.kind === 'lyrics') {
    if (doc.albumArtLayer?.visible) ids.push(doc.albumArtLayer.assetId);
  }
  ids.push(...sectionBackgrounds(doc).map((b) => b.assetId));
  return [...new Set(ids.filter((v): v is string => typeof v === 'string'))];
}

/** 편집기가 다루고 렌더 작업에 스냅샷으로 넘기는 전체 문서 */
export const ProjectDoc = ProjectSettings.extend({
  title: z.string().max(120),
  tracks: z.array(ProjectTrackDoc).max(100)
});
export type ProjectDoc = z.infer<typeof ProjectDoc>;

export const DEFAULT_PROJECT_TITLE: Record<ProjectKind, string> = { playlist: '새 플레이리스트', lyrics: '새 가사 영상' };

export function createDefaultSettings(title = '새 플레이리스트', kind: ProjectKind = 'playlist'): ProjectSettings {
  const s = createPlaylistSettings(title);
  if (kind === 'playlist') return s;
  // 가사 영상: 왼쪽에 앨범아트, 그 아래 곡 제목·아티스트, 오른쪽에 가사. 배경은 같은 이미지를 흐리게
  return {
    ...s,
    kind,
    background: { ...s.background, blur: 40, dim: 0.45 },
    titleLayer: { ...s.titleLayer, text: '', subtitle: '', size: 44, subtitleSize: 30, align: 'center', position: { x: 0.27, y: 0.75 } },
    tracklistLayer: { ...s.tracklistLayer, visible: false }
  };
}

function createPlaylistSettings(title: string): ProjectSettings {
  return {
    version: 1,
    kind: 'playlist',
    output: { width: 1920, height: 1080, fps: 30 },
    background: { assetId: null, videoAssetId: null, fit: 'cover', color: '#101014', dim: 0.3, blur: 0, zoom: 1, focusX: 0.5, focusY: 0.5 },
    titleLayer: {
      visible: true,
      text: title,
      subtitle: '',
      font: 'noto-sans-kr',
      size: 84,
      color: '#FFFFFF',
      position: { x: 0.05, y: 0.09 },
      shadow: true,
      align: 'left',
      subtitleSize: 30.72
    },
    tracklistLayer: {
      visible: true,
      position: 'right',
      highlightCurrent: true,
      showTimestamps: true,
      font: 'noto-sans-kr',
      size: 27,
      color: '#FFFFFF',
      shadow: true,
      box: null,
      columns: null,
      lineSpacing: 1,
      align: 'left'
    },
    songTransition: { video: 0.5, audio: 0 },
    progressLayer: defaultProgressLayer(),
    visualizerLayer: defaultVisualizerLayer(),
    lyricsLayer: defaultLyricsLayer(),
    albumArtLayer: defaultAlbumArtLayer()
  };
}

/** 기본 배경 템플릿 (단색). 이미지 없이 바로 고를 수 있는 색 */
export const BACKGROUND_PRESETS: readonly { name: string; color: string }[] = [
  { name: '밤', color: '#101014' },
  { name: '노을', color: '#3A2E2A' },
  { name: '깊은 바다', color: '#16233A' },
  { name: '숲', color: '#1C2A22' },
  { name: '와인', color: '#3A1F2B' },
  { name: '먹색', color: '#26262E' }
];
