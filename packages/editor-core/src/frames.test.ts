import { describe, expect, it } from 'vitest';
import { createDefaultSettings, type ProjectDoc } from '@outpaly/shared';
import { frameStateAt, renderPlan } from './frames.ts';

function doc(transition: 'none' | 'fade' | 'slide', times: number[], duration = 10): ProjectDoc {
  const s = createDefaultSettings('가사', 'lyrics');
  s.lyricsLayer.transition = transition;
  s.lyricsLayer.transitionDuration = 0.4;
  s.lyricsLayer.lines = times.map((time, i) => ({ time, text: `줄${i}` }));
  return {
    ...s,
    title: '가사',
    tracks: [
      {
        id: 'pt',
        trackId: 't',
        displayTitle: '곡',
        displayArtist: '',
        sourceDuration: duration,
        trimStart: 0,
        trimEnd: null,
        gain: 0,
        gapAfter: 0,
        background: null
      }
    ]
  };
}
const sum = (fs: { duration: number }[]) => Math.round(fs.reduce((a, f) => a + f.duration, 0) * 1000) / 1000;

describe('renderPlan', () => {
  it('전환이 없으면 가사 줄마다 한 장', () => {
    const plan = renderPlan(doc('none', [2, 5]), 30);
    expect(plan.map((f) => [f.start, f.duration, f.state.current, f.state.transition])).toEqual([
      [0, 2, -1, null],
      [2, 3, 0, null],
      [5, 5, 1, null]
    ]);
  });

  it('전환이 있으면 줄이 바뀐 뒤 0.4초를 1/30초 프레임으로 나누고, 길이 합은 그대로', () => {
    const plan = renderPlan(doc('slide', [2, 5]), 30);
    expect(sum(plan)).toBe(10);
    const moving = plan.filter((f) => f.state.transition);
    // 줄 바뀜 2번 × (12프레임 중 마지막 1장은 정지 화면과 같아서 합쳐짐)
    expect(moving.length).toBe(2 * 11);
    expect(moving[0]).toMatchObject({ start: 2, state: { current: 0, transition: { from: -1 } } });
    expect(moving[0]!.state.transition!.progress).toBeCloseTo(1 / 12);
    // 시작 시각은 겹치지도 비지도 않는다
    for (let i = 1; i < plan.length; i++) expect(plan[i]!.start).toBeCloseTo(plan[i - 1]!.start + plan[i - 1]!.duration, 3);
  });

  it('구간이 전환보다 짧으면 그 구간 안에서만 움직인다', () => {
    const plan = renderPlan(doc('fade', [2, 2.1]), 30);
    expect(sum(plan)).toBe(10);
    const first = plan.filter((f) => f.start >= 2 && f.start < 2.1);
    expect(first.every((f) => f.state.current === 0)).toBe(true);
    expect(first.length).toBe(3);
  });
});

describe('frameStateAt', () => {
  it('줄이 바뀐 뒤 전환 시간 동안 진행률을 준다', () => {
    const d = doc('slide', [2, 5]);
    expect(frameStateAt(d, 1)).toEqual({ current: -1, transition: null });
    const mid = frameStateAt(d, 2.2);
    expect(mid.current).toBe(0);
    expect(mid.transition!.from).toBe(-1);
    expect(mid.transition!.progress).toBeCloseTo(0.5);
    expect(frameStateAt(d, 2.5)).toEqual({ current: 0, transition: null });
    expect(frameStateAt(doc('none', [2, 5]), 2.2)).toEqual({ current: 0, transition: null });
  });
});
