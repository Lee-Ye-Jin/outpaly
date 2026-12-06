import { describe, expect, it } from 'vitest';
import { LAYOUT_PRESETS, layoutPresetsFor, withOutput } from './layout-presets.ts';
import { ProjectSettings, createDefaultSettings } from './project-doc.ts';

describe('배치 프리셋', () => {
  it('종류마다 프리셋이 있고, 적용한 결과는 저장할 수 있는 설정이다', () => {
    expect(layoutPresetsFor('playlist').length).toBeGreaterThan(1);
    expect(layoutPresetsFor('lyrics').length).toBeGreaterThan(1);
    for (const p of LAYOUT_PRESETS) {
      const out = p.apply(createDefaultSettings('제목', p.kind));
      expect(ProjectSettings.safeParse(out).success, p.id).toBe(true);
    }
  });

  it('위치만 바꾸고 색·글꼴·배경·가사 내용은 그대로 둔다', () => {
    const s = createDefaultSettings('가사', 'lyrics');
    s.background.color = '#123456';
    s.lyricsLayer.font = 'gowun-dodum';
    s.lyricsLayer.lines = [{ time: 1, text: '가사', pronunciation: '', translation: '' }];
    s.titleLayer.color = '#ABCDEF';
    for (const p of layoutPresetsFor('lyrics')) {
      const out = p.apply(s);
      expect(out.background).toEqual(s.background);
      expect(out.lyricsLayer.font).toBe('gowun-dodum');
      expect(out.lyricsLayer.lines).toEqual(s.lyricsLayer.lines);
      expect(out.titleLayer.color).toBe('#ABCDEF');
      expect(out.kind).toBe('lyrics');
    }
  });

  it('가사 영상 기본 설정은 첫 프리셋과 같은 배치다', () => {
    const s = createDefaultSettings('가사', 'lyrics');
    const out = layoutPresetsFor('lyrics')[0]!.apply(s);
    expect(out.lyricsLayer.box).toEqual(s.lyricsLayer.box);
    expect(out.albumArtLayer.position).toEqual(s.albumArtLayer.position);
    expect(out.titleLayer.position).toEqual(s.titleLayer.position);
  });
});

describe('세로 9:16', () => {
  it('세로 프리셋이 따로 있고, 방향을 바꾸면 그 방향의 첫 배치가 적용된다', () => {
    for (const kind of ['playlist', 'lyrics'] as const) {
      const portrait = layoutPresetsFor(kind, 'portrait');
      expect(portrait.length).toBeGreaterThan(1);
      const s = createDefaultSettings('x', kind);
      const v = withOutput(s, { width: 1080, height: 1920, fps: 30 });
      expect(v.output).toEqual({ width: 1080, height: 1920, fps: 30 });
      expect(v).toEqual(portrait[0]!.apply({ ...s, output: v.output }));
      expect(ProjectSettings.safeParse(v).success).toBe(true);
      // 해상도만 바꾸면 배치는 그대로
      const small = withOutput(v, { width: 720, height: 1280, fps: 30 });
      expect(small.titleLayer).toEqual(v.titleLayer);
    }
  });

  it('지원하지 않는 크기 조합은 저장할 수 없다', () => {
    const s = createDefaultSettings('x');
    expect(ProjectSettings.safeParse({ ...s, output: { width: 1920, height: 1920, fps: 30 } }).success).toBe(false);
    expect(ProjectSettings.safeParse({ ...s, output: { width: 720, height: 1280, fps: 30 } }).success).toBe(true);
  });
});
