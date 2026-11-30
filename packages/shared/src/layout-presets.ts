// 화면 배치 프리셋: 위치·크기·정렬·보이기만 바꾼다 (색·글꼴·배경·가사 내용은 그대로).
// 편집기의 "배치" 카드가 쓰고, 카드 미리보기도 이 함수를 적용한 설정으로 그린다.

import type { ProjectKind, ProjectSettings } from './project-doc.ts';

export interface LayoutPreset {
  id: string;
  kind: ProjectKind;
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
    name: '자막형',
    description: '앨범아트를 가운데 크게, 가사는 아래 자막처럼 한 줄',
    apply: (s) => ({
      ...s,
      albumArtLayer: { ...s.albumArtLayer, visible: true, size: 0.56, position: { x: 0.5, y: 0.4 } },
      titleLayer: title(s, { visible: true, position: { x: 0.04, y: 0.06 }, align: 'left' }),
      lyricsLayer: { ...s.lyricsLayer, visible: true, box: { x: 0.08, y: 0.86, width: 0.84 }, align: 'center', contextLines: 0 }
    })
  }
];

export const layoutPresetsFor = (kind: ProjectKind) => LAYOUT_PRESETS.filter((p) => p.kind === kind);
