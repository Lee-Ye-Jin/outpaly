// 화면 배치 프리셋: 위치·크기·정렬·보이기만 바꾼다 (색·글꼴·배경·가사 내용은 그대로).
// 편집기의 "배치" 카드가 쓰고, 카드 미리보기도 이 함수를 적용한 설정으로 그린다.

import { orientationOf, type Orientation, type ProjectKind, type ProjectSettings } from './project-doc.ts';

export interface LayoutPreset {
  id: string;
  kind: ProjectKind;
  /** 가로(16:9) / 세로(9:16) 화면용 */
  orientation: Orientation;
  name: string;
  description: string;
  apply: (s: ProjectSettings) => ProjectSettings;
}

type Title = Partial<ProjectSettings['titleLayer']>;
const title = (s: ProjectSettings, patch: Title) => ({ ...s.titleLayer, ...patch });

export const LAYOUT_PRESETS: readonly LayoutPreset[] = [
  // ---------- 플레이리스트 ----------
  {
    id: 'list-right',
    kind: 'playlist',
    orientation: 'landscape',
    name: '오른쪽 목록',
    description: '제목은 왼쪽 위, 곡 목록은 오른쪽',
    apply: (s) => ({
      ...s,
      titleLayer: title(s, { position: { x: 0.05, y: 0.09 }, align: 'left' }),
      tracklistLayer: { ...s.tracklistLayer, visible: true, position: 'right', box: null, columns: null, align: 'left' }
    })
  },
  {
    id: 'list-left',
    kind: 'playlist',
    orientation: 'landscape',
    name: '왼쪽 목록',
    description: '제목은 오른쪽 위, 곡 목록은 왼쪽',
    apply: (s) => ({
      ...s,
      titleLayer: title(s, { position: { x: 0.95, y: 0.09 }, align: 'right' }),
      tracklistLayer: { ...s.tracklistLayer, visible: true, position: 'left', box: null, columns: null, align: 'left' }
    })
  },
  {
    id: 'list-bottom',
    kind: 'playlist',
    orientation: 'landscape',
    name: '아래 목록',
    description: '제목은 왼쪽 위, 곡 목록은 아래 두 줄',
    apply: (s) => ({
      ...s,
      titleLayer: title(s, { position: { x: 0.05, y: 0.09 }, align: 'left' }),
      tracklistLayer: { ...s.tracklistLayer, visible: true, position: 'bottom', box: null, columns: null, align: 'left' }
    })
  },
  {
    id: 'list-center',
    kind: 'playlist',
    orientation: 'landscape',
    name: '가운데',
    description: '제목과 곡 목록을 가운데 정렬',
    apply: (s) => ({
      ...s,
      titleLayer: title(s, { position: { x: 0.5, y: 0.1 }, align: 'center' }),
      tracklistLayer: { ...s.tracklistLayer, visible: true, box: { x: 0.25, y: 0.34, width: 0.5 }, columns: 1, align: 'center' }
    })
  },

  // ---------- 가사 영상 ----------
  {
    id: 'art-left',
    kind: 'lyrics',
    orientation: 'landscape',
    name: '앨범아트 왼쪽',
    description: '왼쪽에 앨범아트와 곡 정보, 오른쪽에 가사',
    apply: (s) => ({
      ...s,
      albumArtLayer: { ...s.albumArtLayer, visible: true, size: 0.5, position: { x: 0.27, y: 0.45 } },
      titleLayer: title(s, { visible: true, position: { x: 0.27, y: 0.75 }, align: 'center' }),
      lyricsLayer: { ...s.lyricsLayer, visible: true, box: { x: 0.5, y: 0.5, width: 0.44 }, align: 'left' }
    })
  },
  {
    id: 'art-right',
    kind: 'lyrics',
    orientation: 'landscape',
    name: '앨범아트 오른쪽',
    description: '오른쪽에 앨범아트와 곡 정보, 왼쪽에 가사',
    apply: (s) => ({
      ...s,
      albumArtLayer: { ...s.albumArtLayer, visible: true, size: 0.5, position: { x: 0.73, y: 0.45 } },
      titleLayer: title(s, { visible: true, position: { x: 0.73, y: 0.75 }, align: 'center' }),
      lyricsLayer: { ...s.lyricsLayer, visible: true, box: { x: 0.06, y: 0.5, width: 0.44 }, align: 'right' }
    })
  },
  {
    id: 'lyrics-center',
    kind: 'lyrics',
    orientation: 'landscape',
    name: '가사만 가운데',
    description: '앨범아트 없이 가사를 크게 가운데, 곡 정보는 위',
    apply: (s) => ({
      ...s,
      albumArtLayer: { ...s.albumArtLayer, visible: false },
      titleLayer: title(s, { visible: true, position: { x: 0.5, y: 0.07 }, align: 'center' }),
      lyricsLayer: { ...s.lyricsLayer, visible: true, box: { x: 0.1, y: 0.52, width: 0.8 }, align: 'center' }
    })
  },
  {
    id: 'subtitle',
    kind: 'lyrics',
    orientation: 'landscape',
    name: '자막형',
    description: '앨범아트를 가운데 크게, 가사는 아래 자막처럼 한 줄',
    apply: (s) => ({
      ...s,
      albumArtLayer: { ...s.albumArtLayer, visible: true, size: 0.56, position: { x: 0.5, y: 0.4 } },
      titleLayer: title(s, { visible: true, position: { x: 0.04, y: 0.06 }, align: 'left' }),
      lyricsLayer: { ...s.lyricsLayer, visible: true, box: { x: 0.08, y: 0.86, width: 0.84 }, align: 'center', contextLines: 0 }
    })
  },

  // ---------- 세로 (9:16) 플레이리스트 ----------
  {
    id: 'portrait-list',
    kind: 'playlist',
    orientation: 'portrait',
    name: '위 제목 · 목록',
    description: '제목은 위 가운데, 곡 목록은 그 아래',
    apply: (s) => ({
      ...s,
      titleLayer: title(s, { position: { x: 0.5, y: 0.08 }, align: 'center' }),
      tracklistLayer: { ...s.tracklistLayer, visible: true, box: { x: 0.1, y: 0.26, width: 0.8 }, columns: 1, align: 'left' }
    })
  },
  {
    id: 'portrait-list-center',
    kind: 'playlist',
    orientation: 'portrait',
    name: '가운데',
    description: '제목과 곡 목록을 가운데 정렬',
    apply: (s) => ({
      ...s,
      titleLayer: title(s, { position: { x: 0.5, y: 0.12 }, align: 'center' }),
      tracklistLayer: { ...s.tracklistLayer, visible: true, box: { x: 0.1, y: 0.32, width: 0.8 }, columns: 1, align: 'center' }
    })
  },

  // ---------- 세로 (9:16) 가사 영상 ----------
  {
    id: 'portrait-art-top',
    kind: 'lyrics',
    orientation: 'portrait',
    name: '앨범아트 위',
    description: '위에 앨범아트와 곡 정보, 아래에 가사',
    apply: (s) => ({
      ...s,
      albumArtLayer: { ...s.albumArtLayer, visible: true, size: 0.72, position: { x: 0.5, y: 0.28 } },
      titleLayer: title(s, { visible: true, position: { x: 0.5, y: 0.5 }, align: 'center' }),
      lyricsLayer: { ...s.lyricsLayer, visible: true, box: { x: 0.08, y: 0.74, width: 0.84 }, align: 'center' }
    })
  },
  {
    id: 'portrait-lyrics-center',
    kind: 'lyrics',
    orientation: 'portrait',
    name: '가사만 가운데',
    description: '앨범아트 없이 가사를 가운데, 곡 정보는 위',
    apply: (s) => ({
      ...s,
      albumArtLayer: { ...s.albumArtLayer, visible: false },
      titleLayer: title(s, { visible: true, position: { x: 0.5, y: 0.08 }, align: 'center' }),
      lyricsLayer: { ...s.lyricsLayer, visible: true, box: { x: 0.08, y: 0.5, width: 0.84 }, align: 'center' }
    })
  },
  {
    id: 'portrait-subtitle',
    kind: 'lyrics',
    orientation: 'portrait',
    name: '자막형',
    description: '앨범아트를 가운데 크게, 가사는 아래 자막처럼 한 줄',
    apply: (s) => ({
      ...s,
      albumArtLayer: { ...s.albumArtLayer, visible: true, size: 0.84, position: { x: 0.5, y: 0.42 } },
      titleLayer: title(s, { visible: true, position: { x: 0.06, y: 0.05 }, align: 'left' }),
      lyricsLayer: { ...s.lyricsLayer, visible: true, box: { x: 0.06, y: 0.8, width: 0.88 }, align: 'center', contextLines: 0 }
    })
  }
];

export const layoutPresetsFor = (kind: ProjectKind, orientation: Orientation = 'landscape') =>
  LAYOUT_PRESETS.filter((p) => p.kind === kind && p.orientation === orientation);

/** 출력 크기를 바꾼다. 가로↔세로가 바뀌면 그 방향의 첫 배치 프리셋을 함께 적용한다 (가로 배치는 세로 화면에 맞지 않아서) */
export function withOutput(s: ProjectSettings, output: ProjectSettings['output']): ProjectSettings {
  const next = { ...s, output };
  if (orientationOf(output) === orientationOf(s.output)) return next;
  const preset = layoutPresetsFor(s.kind, orientationOf(output))[0];
  return preset ? preset.apply(next) : next;
}
