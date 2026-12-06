import { describe, expect, it } from 'vitest';
import { createDefaultSettings, type LyricLine, type ProjectTrackDoc } from '@outpaly/shared';
import { backgroundSections, clampLyricTime, lyricBlocks, tickStep, waveformPeaks } from './edit-timeline.ts';

const L = (time: number | null, text = 'x', extra: Partial<LyricLine> = {}): LyricLine => ({ time, text, pronunciation: '', translation: '', ...extra });

describe('가사 블록', () => {
  it('시간 있는 줄만, 다음 줄 시작까지. 곡 앞부분을 잘랐으면 그만큼 당기고 영상 밖은 뺀다', () => {
    const lines = [L(0.5, '전주 전'), L(2), L(null), L(4, ' '), L(9)];
    expect(lyricBlocks(lines, 1, 6)).toEqual([
      { index: 0, start: 0, end: 1, blank: false },
      { index: 1, start: 1, end: 3, blank: false },
      { index: 3, start: 3, end: 6, blank: true }
    ]);
  });
});

describe('줄 시간 옮기기', () => {
  const lines = [L(1), L(null), L(3), L(5)];
  it('앞뒤 시간 있는 줄 사이로 제한하고 0.01초로 맞춘다', () => {
    expect(clampLyricTime(lines, 2, 4.123)).toBe(4.12);
    expect(clampLyricTime(lines, 2, 0.2)).toBe(1.05);
    expect(clampLyricTime(lines, 2, 9)).toBe(4.95);
    expect(clampLyricTime(lines, 0, -3)).toBe(0);
    expect(clampLyricTime(lines, 3, 100)).toBe(100);
  });
});

describe('배경 구간', () => {
  const s = createDefaultSettings('t', 'lyrics');
  const track = { trimStart: 0, trimEnd: null, gapAfter: 0, gain: 0, sourceDuration: 10 } as unknown as ProjectTrackDoc;
  const blue = { ...s.background, color: '#0000FF' };
  it('가사 영상: 배경을 바꾼 줄마다 나뉘고, 바꾸지 않은 줄은 이어진다', () => {
    const doc = { ...s, tracks: [track], lyricsLayer: { ...s.lyricsLayer, lines: [L(1), L(3, 'b', { background: blue }), L(6), L(8, 'd', { background: s.background })] } };
    expect(backgroundSections(doc)).toEqual([
      { owner: -1, start: 0, end: 3 },
      { owner: 1, start: 3, end: 8 },
      { owner: 3, start: 8, end: 10 }
    ]);
  });
  it('곡이 없으면 빈 목록', () => {
    expect(backgroundSections({ ...s, tracks: [] })).toEqual([]);
  });
});

describe('파형·눈금', () => {
  it('구간마다 가장 큰 진폭', () => {
    const a = new Float32Array([0, 0.5, -0.9, 0.1, 0, 0]);
    const b = new Float32Array([0, 0, 0, 0, 0.3, 0]);
    expect([...waveformPeaks([a, b], 3)].map((v) => Math.round(v * 10) / 10)).toEqual([0.5, 0.9, 0.3]);
    expect(waveformPeaks([], 4)).toHaveLength(4);
  });
  it('눈금 사이가 충분히 벌어지는 간격', () => {
    expect(tickStep(200)).toBe(0.5);
    expect(tickStep(40)).toBe(2);
    expect(tickStep(1)).toBe(120);
  });
});
