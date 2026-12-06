import { describe, expect, it } from 'vitest';
import { createDefaultSettings, type ProjectDoc } from '@outpaly/shared';
import { backgroundRect, drawFrame, drawFrameState, type FrameContext } from './draw-frame.ts';

const bg = (over: Partial<{ fit: 'cover' | 'contain'; zoom: number; focusX: number; focusY: number }> = {}) => ({
  fit: 'cover' as const,
  zoom: 1,
  focusX: 0.5,
  focusY: 0.5,
  ...over
});

describe('backgroundRect', () => {
  it('cover: 세로로 긴 사진은 가로를 꽉 채우고 위아래를 가운데 기준으로 자른다', () => {
    const r = backgroundRect({ width: 1000, height: 2000 }, bg());
    expect(r).toEqual({ x: 0, y: (1080 - 3840) / 2, w: 1920, h: 3840 });
  });

  it('cover + focusY=0 이면 사진 맨 위가 보인다, 1 이면 맨 아래', () => {
    expect(backgroundRect({ width: 1000, height: 2000 }, bg({ focusY: 0 })).y).toBeCloseTo(0); // -0 도 같은 위치
    expect(backgroundRect({ width: 1000, height: 2000 }, bg({ focusY: 1 })).y).toBe(1080 - 3840);
  });

  it('contain: 이미지 전체가 보이고 남는 곳이 생긴다', () => {
    const r = backgroundRect({ width: 1000, height: 1000 }, bg({ fit: 'contain' }));
    expect(r).toEqual({ x: (1920 - 1080) / 2, y: 0, w: 1080, h: 1080 });
  });

  it('zoom 2 는 두 배로 키우고 가운데를 유지한다', () => {
    const r = backgroundRect({ width: 1920, height: 1080 }, bg({ zoom: 2 }));
    expect(r).toEqual({ x: -960, y: -540, w: 3840, h: 2160 });
  });
});

/** 호출을 기록하는 가짜 캔버스 */
function recorder(scale = 1) {
  const calls: { op: string; shadowBlur: number; shadowColor: string }[] = [];
  const ctx: FrameContext = {
    fillStyle: '',
    font: '',
    globalAlpha: 1,
    textBaseline: '',
    shadowColor: 'rgba(0,0,0,0)',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save() {},
    restore() {},
    scale() {},
    fillRect() {
      calls.push({ op: 'rect', shadowBlur: ctx.shadowBlur, shadowColor: ctx.shadowColor });
    },
    fillText() {
      calls.push({ op: 'text', shadowBlur: ctx.shadowBlur, shadowColor: ctx.shadowColor });
    },
    measureText: (t) => ({ width: t.length * 10 }),
    drawImage() {
      calls.push({ op: 'image', shadowBlur: ctx.shadowBlur, shadowColor: ctx.shadowColor });
    },
    beginPath() {},
    moveTo() {},
    arcTo() {},
    arc() {},
    closePath() {},
    clip() {},
    fill() {},
    getTransform: () => ({ a: scale, b: 0 })
  };
  return { ctx, calls };
}

const doc = (shadow: boolean): ProjectDoc => {
  const s = createDefaultSettings('제목');
  s.titleLayer.shadow = shadow;
  s.tracklistLayer.shadow = shadow;
  return { ...s, title: '제목', tracks: [] };
};

describe('drawFrame 글자 그림자', () => {
  it('그림자를 켜면 글자에만 그림자, 배경에는 없다', () => {
    const { ctx, calls } = recorder();
    drawFrame(ctx, doc(true), -1, null);
    expect(calls.filter((c) => c.op === 'rect').every((c) => c.shadowBlur === 0)).toBe(true);
    expect(calls.filter((c) => c.op === 'text').every((c) => c.shadowBlur > 0)).toBe(true);
  });

  it('그림자를 끄면 그림자가 없다', () => {
    const { ctx, calls } = recorder();
    drawFrame(ctx, doc(false), -1, null);
    expect(calls.every((c) => c.shadowBlur === 0)).toBe(true);
  });

  it('작게 그릴 때(썸네일)는 그림자도 같은 비율로 작아진다', () => {
    const full = recorder(1);
    const thumb = recorder(0.25);
    drawFrame(full.ctx, doc(true), -1, null);
    drawFrame(thumb.ctx, doc(true), -1, null);
    const blur = (cs: typeof full.calls) => cs.find((c) => c.op === 'text')!.shadowBlur;
    expect(blur(thumb.calls)).toBeCloseTo(blur(full.calls) * 0.25, 6);
  });
});

// ---------- 배치 (직접 배치·정렬·열·줄 간격) ----------

/** fillText 의 글자와 x 를 기록하는 가짜 캔버스 (글자 하나 = 10px) */
function textRecorder() {
  const texts: { text: string; x: number; y: number }[] = [];
  const ctx: FrameContext = {
    fillStyle: '',
    font: '',
    globalAlpha: 1,
    textBaseline: '',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save() {},
    restore() {},
    scale() {},
    fillRect() {},
    fillText(text, x, y) {
      texts.push({ text, x, y });
    },
    measureText: (t) => ({ width: t.length * 10 }),
    drawImage() {},
    beginPath() {},
    moveTo() {},
    arcTo() {},
    arc() {},
    closePath() {},
    clip() {},
    fill() {}
  };
  return { ctx, texts };
}

const withTracks = (n: number, tweak: (s: ReturnType<typeof createDefaultSettings>) => void = () => {}): ProjectDoc => {
  const s = createDefaultSettings('제목');
  s.tracklistLayer.showTimestamps = false;
  tweak(s);
  return {
    ...s,
    title: '제목',
    tracks: Array.from({ length: n }, (_, i) => ({
      id: `t${i}`,
      trackId: `t${i}`,
      displayTitle: `곡${i}`,
      displayArtist: '',
      sourceDuration: 60,
      trimStart: 0,
      trimEnd: null,
      gain: 0,
      gapAfter: 0,
      background: null
    }))
  };
};

describe('drawFrame 배치', () => {
  it('기본 배치(오른쪽)는 예전과 같은 자리에 그린다 (기존 프로젝트의 모양이 바뀌지 않음)', () => {
    const { ctx, texts } = textRecorder();
    const layout = drawFrame(ctx, withTracks(3), -1, null);
    expect(layout.tracklist!.x).toBeCloseTo(1920 - 35 * 19.2);
    expect(layout.tracklist!.y).toBeCloseTo(14 * 19.2);
    expect(layout.tracklist!.w).toBeCloseTo(30 * 19.2);
    const first = texts.find((t) => t.text === '곡0')!;
    expect(first.x).toBeCloseTo(1920 - 35 * 19.2);
    // 제목도 예전 위치 (왼쪽 정렬, x = 5%)
    expect(layout.title!.x).toBeCloseTo(96);
  });

  it('직접 배치(box)가 있으면 기본 배치 대신 그 자리에 그린다', () => {
    const { ctx } = textRecorder();
    const layout = drawFrame(ctx, withTracks(3, (s) => (s.tracklistLayer.box = { x: 0.25, y: 0.5, width: 0.5 })), -1, null);
    expect(layout.tracklist).toMatchObject({ x: 480, y: 540, w: 960 });
  });

  it('열 개수와 줄 간격이 높이에 반영된다', () => {
    const h = (tweak: (s: ReturnType<typeof createDefaultSettings>) => void) => drawFrame(textRecorder().ctx, withTracks(6, tweak), -1, null).tracklist!.h;
    const base = h(() => {});
    expect(h((s) => (s.tracklistLayer.columns = 2))).toBeCloseTo(base / 2); // 6줄 → 3줄
    expect(h((s) => (s.tracklistLayer.lineSpacing = 1.5))).toBeCloseTo(base * 1.5);
  });

  it('트랙리스트 정렬: 오른쪽 정렬이면 각 줄이 칸 오른쪽 끝에 맞는다', () => {
    const { ctx, texts } = textRecorder();
    drawFrame(ctx, withTracks(2, (s) => {
      s.tracklistLayer.box = { x: 0.1, y: 0.1, width: 0.5 };
      s.tracklistLayer.align = 'right';
    }), -1, null);
    const line = texts.find((t) => t.text === '곡0')!;
    expect(line.x + '곡0'.length * 10).toBeCloseTo(192 + 960);
  });

  it('제목 가운데 정렬: position.x 가 제목 덩어리의 가운데가 된다', () => {
    const { ctx, texts } = textRecorder();
    const layout = drawFrame(ctx, withTracks(0, (s) => {
      s.titleLayer.align = 'center';
      s.titleLayer.position = { x: 0.5, y: 0.4 };
      s.titleLayer.text = '가운데';
      s.titleLayer.subtitle = '부제는 더 길어요';
    }), -1, null);
    expect(layout.title!.x + layout.title!.w / 2).toBeCloseTo(960);
    const title = texts.find((t) => t.text === '가운데')!;
    expect(title.x + 30 / 2).toBeCloseTo(960); // 짧은 제목도 가운데
  });
});

describe('가사 영상', () => {
  const lyrics = (lines: string[], tweak: (s: ReturnType<typeof createDefaultSettings>) => void = () => {}): ProjectDoc => {
    const s = createDefaultSettings('가사', 'lyrics');
    s.lyricsLayer.lines = lines.map((text, i) => ({ time: i * 5, text, pronunciation: '', translation: '' }));
    tweak(s);
    return { ...withTracks(1), ...s, title: '가사', tracks: withTracks(1).tracks };
  };

  it('지금 줄을 칸 가운데에, 앞뒤 줄을 위아래에 그린다', () => {
    const { ctx, texts } = textRecorder();
    const layout = drawFrame(ctx, lyrics(['첫째', '둘째', '셋째', '넷째']), 1, null);
    expect(texts.map((t) => t.text)).toEqual(['둘째', '셋째', '첫째']);
    const y = (text: string) => texts.find((t) => t.text === text)!.y;
    expect(y('첫째')).toBeLessThan(y('둘째'));
    expect(y('셋째')).toBeGreaterThan(y('둘째'));
    // 지금 줄의 세로 가운데 = box.y (0.5 → 540)
    expect(Math.abs(y('둘째') + 56 * 0.575 - 540)).toBeLessThan(2);
    expect(layout.lyrics!.y + layout.lyrics!.h / 2).toBeCloseTo(540);
    expect(layout.tracklist).toBeNull();
  });

  it('첫 줄 전(-1)에는 앞으로 나올 줄만, 앞뒤 줄 0 이면 아무것도 없다', () => {
    const a = textRecorder();
    drawFrame(a.ctx, lyrics(['첫째', '둘째']), -1, null);
    expect(a.texts.map((t) => t.text)).toEqual(['첫째']);
    const b = textRecorder();
    drawFrame(b.ctx, lyrics(['첫째', '둘째'], (s) => (s.lyricsLayer.contextLines = 0)), -1, null);
    expect(b.texts).toEqual([]);
  });

  it('긴 줄은 칸 너비에 맞춰 줄바꿈한다', () => {
    const { ctx, texts } = textRecorder();
    // 가짜 글꼴은 글자당 10px, 칸 너비 0.1 × 1920 = 192px
    drawFrame(ctx, lyrics(['아주 긴 가사 한 줄을 여러 줄로 나눠서 보여 줘야 해요'], (s) => (s.lyricsLayer.box.width = 0.1)), 0, null);
    expect(texts.length).toBeGreaterThan(1);
    for (const t of texts) expect(t.text.length * 10).toBeLessThanOrEqual(192);
  });

  it('플레이리스트에서는 가사를 그리지 않는다', () => {
    const { ctx, texts } = textRecorder();
    drawFrame(ctx, withTracks(2, (s) => (s.lyricsLayer.lines = [{ time: 0, text: '가사', pronunciation: '', translation: '' }])), 0, null);
    expect(texts.some((t) => t.text === '가사')).toBe(false);
  });
});

describe('가사 전환', () => {
  const lyricsDoc = (transition: 'slide' | 'fade'): ProjectDoc => {
    const s = createDefaultSettings('가사', 'lyrics');
    s.lyricsLayer.transition = transition;
    s.lyricsLayer.lines = ['첫째', '둘째', '셋째', '넷째'].map((text, i) => ({ time: i * 5, text, pronunciation: '', translation: '' }));
    return { ...withTracks(1), ...s, title: '가사', tracks: withTracks(1).tracks };
  };
  const ys = (d: ProjectDoc, current: number, t: { from: number; progress: number } | null) => {
    const { ctx, texts } = textRecorder();
    drawFrame(ctx, d, current, null, undefined, t);
    return Object.fromEntries(texts.map((x) => [x.text, x.y]));
  };

  it('slide: 진행률 0 은 전 화면, 1 은 새 화면과 같고 그 사이는 위로 올라가는 중', () => {
    const d = lyricsDoc('slide');
    const before = ys(d, 1, null);
    const after = ys(d, 2, null);
    expect(ys(d, 2, { from: 1, progress: 0 })['둘째']).toBeCloseTo(before['둘째']!);
    expect(ys(d, 2, { from: 1, progress: 1 })['셋째']).toBeCloseTo(after['셋째']!);
    const mid = ys(d, 2, { from: 1, progress: 0.5 });
    expect(mid['셋째']!).toBeLessThan(before['셋째']!);
    expect(mid['셋째']!).toBeGreaterThan(after['셋째']!);
  });

  it('fade: 전·후 화면을 둘 다 그린다', () => {
    const { ctx, texts } = textRecorder();
    drawFrame(ctx, lyricsDoc('fade'), 2, null, undefined, { from: 1, progress: 0.5 });
    // 전: 첫째·둘째·셋째, 후: 둘째·셋째·넷째
    expect(texts.map((t) => t.text).sort()).toEqual(['넷째', '둘째', '둘째', '셋째', '셋째', '첫째']);
  });
});

describe('곡 사이 크로스페이드', () => {
  it('전환 중이면 전 곡 화면을 보조 캔버스에 그려 진행률만큼 투명하게 겹친다', () => {
    const main = recorder();
    const scratch = recorder();
    const alphas: number[] = [];
    main.ctx.drawImage = () => alphas.push(main.ctx.globalAlpha);
    const d = withTracks(2);
    drawFrameState(main.ctx, d, { current: 1, transition: { from: 0, progress: 0.5 } }, null, undefined, { ctx: scratch.ctx, image: { width: 1, height: 1 } });
    expect(scratch.calls.some((c) => c.op === 'text')).toBe(true);
    expect(alphas).toEqual([0.5]);
    // 전환이 아니면 보조 캔버스를 쓰지 않는다
    const s2 = recorder();
    drawFrameState(main.ctx, d, { current: 1, transition: null }, null, undefined, { ctx: s2.ctx, image: { width: 1, height: 1 } });
    expect(s2.calls).toEqual([]);
  });
});

describe('세로 9:16', () => {
  it('기준 화면이 1080x1920 이 되어 위치 비율이 세로 화면에 맞게 그려진다', () => {
    const s = createDefaultSettings('세로');
    s.output = { width: 720, height: 1280, fps: 30 };
    s.titleLayer.position = { x: 0.5, y: 0.5 };
    s.titleLayer.align = 'center';
    s.tracklistLayer.visible = false;
    const scales: number[] = [];
    const { ctx, texts } = textRecorder();
    ctx.scale = (x) => void scales.push(x);
    const layout = drawFrame(ctx, { ...s, title: '세로', tracks: [] }, -1, null);
    expect(scales[0]).toBeCloseTo(720 / 1080);
    // 가운데 정렬 제목의 가운데 = 1080 의 절반, 세로 위치 = 1920 의 절반
    expect(layout.title!.x + layout.title!.w / 2).toBeCloseTo(540);
    expect(layout.title!.y).toBeCloseTo(960);
    expect(texts.length).toBeGreaterThan(0);
  });
});

describe('번역 가사', () => {
  it('번역은 원문 바로 아래에 작게 그리고, 끄면 그리지 않는다', () => {
    const make = (show: boolean): ProjectDoc => {
      const s = createDefaultSettings('가사', 'lyrics');
      s.lyricsLayer.contextLines = 0;
      s.lyricsLayer.showTranslation = show;
      s.lyricsLayer.lines = [{ time: 0, text: 'Hello', pronunciation: '', translation: '안녕' }];
      return { ...withTracks(1), ...s, title: '가사', tracks: withTracks(1).tracks };
    };
    const a = textRecorder();
    drawFrame(a.ctx, make(true), 0, null);
    const y = Object.fromEntries(a.texts.map((t) => [t.text, t.y]));
    expect(y['안녕']).toBeGreaterThan(y['Hello']!);
    // 원문 + 번역 덩어리의 가운데가 칸 가운데 (540)
    const b = textRecorder();
    drawFrame(b.ctx, make(false), 0, null);
    expect(b.texts.map((t) => t.text)).toEqual(['Hello']);
    expect(y['Hello']).toBeLessThan(b.texts[0]!.y);
  });
});

describe('층 나눠 그리기 (렌더 속도)', () => {
  it('static 은 가사 없이 배경·제목, dynamic 은 배경 없이 가사만 그린다', () => {
    const s = createDefaultSettings('가사', 'lyrics');
    s.titleLayer.text = '곡 제목';
    s.lyricsLayer.lines = [{ time: 0, text: '가사 한 줄', pronunciation: '', translation: '' }];
    const doc: ProjectDoc = { ...withTracks(1), ...s, title: '가사', tracks: withTracks(1).tracks };
    const st = recorder();
    const stText = textRecorder();
    drawFrame(st.ctx, doc, 0, null, undefined, null, null, 'static');
    drawFrame(stText.ctx, doc, 0, null, undefined, null, null, 'static');
    expect(st.calls.some((c) => c.op === 'rect')).toBe(true);
    expect(stText.texts.map((t) => t.text)).toEqual(['곡 제목']);
    const dy = recorder();
    const dyText = textRecorder();
    drawFrame(dy.ctx, doc, 0, null, undefined, null, null, 'dynamic');
    drawFrame(dyText.ctx, doc, 0, null, undefined, null, null, 'dynamic');
    expect(dy.calls.some((c) => c.op === 'rect')).toBe(false);
    expect(dyText.texts.map((t) => t.text)).toEqual(['가사 한 줄']);
  });
});

describe('원문·발음·번역 3줄', () => {
  const make = (tweak: (s: ReturnType<typeof createDefaultSettings>) => void = () => {}): ProjectDoc => {
    const s = createDefaultSettings('가사', 'lyrics');
    s.lyricsLayer.contextLines = 0;
    s.lyricsLayer.lines = [{ time: 0, text: '真面目に', pronunciation: '마지메니', translation: '진지하게' }];
    tweak(s);
    return { ...withTracks(1), ...s, title: '가사', tracks: withTracks(1).tracks };
  };
  it('원문 → 발음 → 번역 순서로 아래로 쌓고, 발음을 끄면 원문·번역만', () => {
    const a = textRecorder();
    drawFrame(a.ctx, make(), 0, null);
    expect(a.texts.map((t) => t.text)).toEqual(['真面目に', '마지메니', '진지하게']);
    const y = a.texts.map((t) => t.y);
    expect(y[0]!).toBeLessThan(y[1]!);
    expect(y[1]!).toBeLessThan(y[2]!);
    const b = textRecorder();
    drawFrame(b.ctx, make((s) => (s.lyricsLayer.showPronunciation = false)), 0, null);
    expect(b.texts.map((t) => t.text)).toEqual(['真面目に', '진지하게']);
  });
  it('판: current 면 지금 묶음 뒤에 반투명 판을 그린다', () => {
    let fills = 0;
    const { ctx } = recorder();
    ctx.fill = () => void fills++;
    drawFrame(ctx, make((s) => (s.lyricsLayer.panel = 'current')), 0, null, undefined, null, null, 'dynamic');
    expect(fills).toBe(1);
    fills = 0;
    drawFrame(ctx, make(), 0, null, undefined, null, null, 'dynamic');
    expect(fills).toBe(0);
  });
});

describe('배경 영상', () => {
  it('영상 배경은 배경 자리를 비워 두고(어둡게만 칠함), 첫 화면 그림을 받으면 그것을 그린다', () => {
    const s = createDefaultSettings('영상');
    s.background.videoAssetId = '00000000-0000-4000-8000-000000000001';
    s.background.dim = 0.3;
    s.titleLayer.visible = false;
    s.tracklistLayer.visible = false;
    const doc: ProjectDoc = { ...s, title: '영상', tracks: [] };
    const a = recorder();
    drawFrame(a.ctx, doc, -1, () => null);
    // 단색 칠하기 없이 어둡게 판 하나만
    expect(a.calls.filter((c) => c.op === 'rect')).toHaveLength(1);
    expect(a.calls.some((c) => c.op === 'image')).toBe(false);
    const b = recorder();
    drawFrame(b.ctx, doc, -1, (id) => (id === s.background.videoAssetId ? { width: 16, height: 9 } : null));
    expect(b.calls.some((c) => c.op === 'image')).toBe(true);
  });
});
