import { describe, expect, it } from 'vitest';
import { createDefaultSettings } from './project-doc.ts';
import { applyTemplate, templateSettingsOf } from './templates.ts';

describe('디자인 템플릿', () => {
  it('저장할 때 가사 줄과 제목 글자는 빼고, 적용할 때 받는 프로젝트의 내용은 그대로 둔다', () => {
    const src = createDefaultSettings('원본', 'lyrics');
    src.background.color = '#123456';
    src.lyricsLayer.size = 90;
    src.lyricsLayer.lines = [{ time: 1, text: '원본 가사', pronunciation: '', translation: '' }];
    src.titleLayer.text = '원본 제목';
    const tpl = templateSettingsOf(src);
    expect(tpl.lyricsLayer.lines).toEqual([]);
    expect(tpl.titleLayer.text).toBe('');

    const target = createDefaultSettings('대상', 'lyrics');
    target.lyricsLayer.lines = [{ time: 2, text: '내 가사', pronunciation: '', translation: '번역' }];
    target.titleLayer.text = '내 제목';
    target.titleLayer.subtitle = '가수';
    const out = applyTemplate(target, tpl);
    expect(out.background.color).toBe('#123456');
    expect(out.lyricsLayer.size).toBe(90);
    expect(out.lyricsLayer.lines).toEqual(target.lyricsLayer.lines);
    expect([out.titleLayer.text, out.titleLayer.subtitle]).toEqual(['내 제목', '가수']);
    expect(out.kind).toBe('lyrics');
  });
});
