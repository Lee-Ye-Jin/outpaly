import { describe, expect, it } from 'vitest';
import { LyricLine, ProjectSettings, createDefaultSettings, effectiveBackground, imageAssetIds, lyricsBackgroundLine, videoAssetIds } from './project-doc.ts';

describe('ProjectSettings 하위 호환', () => {
  it('Phase 4 까지 저장된 설정(새 칸 없음)도 그대로 열리고, 모양이 바뀌지 않는 기본값이 채워진다', () => {
    const old = {
      version: 1,
      output: { width: 1920, height: 1080, fps: 30 },
      background: { assetId: null, fit: 'cover', color: '#3A2E2A', dim: 0.4, blur: 0 },
      titleLayer: {
        visible: true,
        text: '예전 프로젝트',
        subtitle: '',
        font: 'noto-sans-kr',
        size: 84,
        color: '#FFFFFF',
        position: { x: 0.05, y: 0.09 }
      },
      tracklistLayer: {
        visible: true,
        position: 'right',
        highlightCurrent: true,
        showTimestamps: true,
        font: 'noto-sans-kr',
        size: 27,
        color: '#FFFFFF'
      }
    };
    const r = ProjectSettings.safeParse(old);
    expect(r.success).toBe(true);
    expect(r.data!.background).toMatchObject({ color: '#3A2E2A', dim: 0.4, zoom: 1, focusX: 0.5, focusY: 0.5 });
    // 예전 프로젝트에 그림자가 갑자기 생기지 않는다
    expect(r.data!.titleLayer.shadow).toBe(false);
    expect(r.data!.tracklistLayer.shadow).toBe(false);
  });

  it('새 프로젝트는 그림자를 켠 상태로 시작한다', () => {
    const s = createDefaultSettings('새 것');
    expect(ProjectSettings.parse(s)).toEqual(s);
    expect(s.titleLayer.shadow).toBe(true);
  });

  it('범위를 벗어난 확대·위치는 거절한다', () => {
    const s = createDefaultSettings('x');
    expect(ProjectSettings.safeParse({ ...s, background: { ...s.background, zoom: 5 } }).success).toBe(false);
    expect(ProjectSettings.safeParse({ ...s, background: { ...s.background, focusX: 1.5 } }).success).toBe(false);
  });
});

describe('가사 영상 구간별 배경', () => {
  const base = createDefaultSettings('가사', 'lyrics');
  const blue = { ...base.background, color: '#0000FF' };
  const red = { ...base.background, color: '#FF0000' };
  const vid = { ...base.background, videoAssetId: '00000000-0000-4000-8000-000000000001' };
  const img = { ...base.background, assetId: '00000000-0000-4000-8000-000000000002' };
  const doc = {
    ...base,
    tracks: [],
    lyricsLayer: {
      ...base.lyricsLayer,
      lines: [
        { time: 1, text: 'a', pronunciation: '', translation: '' },
        { time: 2, text: 'b', pronunciation: '', translation: '', background: blue },
        { time: 3, text: 'c', pronunciation: '', translation: '' },
        { time: null, text: 'd', pronunciation: '', translation: '', background: red },
        { time: 5, text: 'e', pronunciation: '', translation: '', background: vid },
        { time: 6, text: 'f', pronunciation: '', translation: '', background: img }
      ]
    }
  };

  it('그 줄까지 바꾼 마지막 배경, 없으면 프로젝트 배경. 시간이 없는 줄은 건너뛴다', () => {
    expect(lyricsBackgroundLine(doc, -1)).toBe(-1);
    expect(effectiveBackground(doc, 0)).toBe(doc.background);
    expect(effectiveBackground(doc, 1)).toBe(blue);
    expect(effectiveBackground(doc, 2)).toBe(blue);
    expect(effectiveBackground(doc, 3)).toBe(blue);
    expect(lyricsBackgroundLine(doc, 4)).toBe(4);
  });

  it('구간 배경의 영상·이미지도 쓰는 파일 목록에 들어간다', () => {
    expect(videoAssetIds(doc)).toEqual([vid.videoAssetId]);
    expect(imageAssetIds(doc)).toContain(img.assetId);
  });

  it('줄의 배경은 선택 항목이라 예전 문서도 그대로 읽힌다', () => {
    expect(LyricLine.parse({ time: 1, text: 'x' }).background).toBeUndefined();
    expect(LyricLine.parse({ time: 1, text: 'x', background: blue }).background).toEqual(blue);
  });
});
