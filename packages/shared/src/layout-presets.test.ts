import { describe, expect, it } from 'vitest';
import { LAYOUT_PRESETS, layoutPresetsFor } from './layout-presets.ts';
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
    s.lyricsLayer.lines = [{ time: 1, text: '가사' }];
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
