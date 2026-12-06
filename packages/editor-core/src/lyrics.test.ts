import { describe, expect, it } from 'vitest';
import { createDefaultSettings, type ProjectDoc } from '@outpaly/shared';
import {
  activeLyricIndex,
  clearLyricTimesFrom,
  formatLrcTime,
  frameCurrentAt,
  frameSegments,
  moveLyricText,
  outOfOrderLines,
  parseLrc,
  parsePlainLyrics,
  relinkLyricTimes,
  toLrc
} from './lyrics.ts';

const line = (time: number | null, text: string, translation = '', pronunciation = '') => ({ time, text, pronunciation, translation });

function lyricsDoc(lines: { time: number | null; text: string }[], trim: { start?: number; end?: number | null } = {}): ProjectDoc {
  const s = createDefaultSettings('가사', 'lyrics');
  s.lyricsLayer.lines = lines.map((l) => ({ pronunciation: '', translation: '', ...l }));
  return {
    ...s,
    title: '가사',
    tracks: [
      {
        id: 'pt',
        trackId: 't',
        displayTitle: '곡',
        displayArtist: '',
        sourceDuration: 20,
        trimStart: trim.start ?? 0,
        trimEnd: trim.end ?? null,
        gain: 0,
        gapAfter: 0,
        background: null
      }
    ]
  };
}

describe('activeLyricIndex', () => {
  const lines = [line(2, 'a'), line(null, 'b'), line(5, 'c')];
  it('전주는 -1, 시간이 없는 줄은 건너뛴다', () => {
    expect(activeLyricIndex(lines, 0)).toBe(-1);
    expect(activeLyricIndex(lines, 2)).toBe(0);
    expect(activeLyricIndex(lines, 4.9)).toBe(0);
    expect(activeLyricIndex(lines, 5)).toBe(2);
  });
  it('순서가 꼬인 줄을 찾는다', () => {
    expect([...outOfOrderLines([line(3, 'a'), line(1, 'b'), line(4, 'c')])]).toEqual([1]);
  });
});

describe('frameSegments', () => {
  it('가사 줄이 바뀔 때마다 나누고, 합하면 영상 길이', () => {
    const segs = frameSegments(lyricsDoc([line(2, 'a'), line(5, 'b'), line(null, 'c'), line(9, 'd')]));
    expect(segs).toEqual([
      { start: 0, duration: 2, current: -1 },
      { start: 2, duration: 3, current: 0 },
      { start: 5, duration: 4, current: 1 },
      { start: 9, duration: 11, current: 3 }
    ]);
  });
  it('구간을 자르면 가사도 같이 당겨지고, 영상 밖 줄은 버린다', () => {
    const segs = frameSegments(lyricsDoc([line(2, 'a'), line(5, 'b'), line(15, 'c')], { start: 4, end: 12 }));
    // 영상 0초 = 원곡 4초 → 'a' 가 이미 떠 있다
    expect(segs).toEqual([
      { start: 0, duration: 1, current: 0 },
      { start: 1, duration: 7, current: 1 }
    ]);
    expect(frameCurrentAt(lyricsDoc([line(2, 'a'), line(5, 'b')], { start: 4 }), 0.5)).toBe(0);
  });
  it('같은 시각의 줄은 하나로 합친다', () => {
    const segs = frameSegments(lyricsDoc([line(3, 'a'), line(3, 'b')]));
    expect(segs.map((s) => s.current)).toEqual([-1, 1]);
  });
  it('가사를 숨기면 한 장', () => {
    const doc = lyricsDoc([line(3, 'a')]);
    doc.lyricsLayer.visible = false;
    expect(frameSegments(doc)).toEqual([{ start: 0, duration: 20, current: -1 }]);
  });
});

describe('.lrc', () => {
  it('여러 시각·offset·메타데이터·단어별 시각을 읽는다', () => {
    const r = parseLrc('﻿[ti:노래]\r\n[ar:가수]\n[offset:500]\n[00:12.5]첫 줄\n[00:03.00][00:20.00]<00:03.10>후렴\n[by:x]\n');
    expect(r.title).toBe('노래');
    expect(r.artist).toBe('가수');
    expect(r.timed).toBe(true);
    expect(r.lines).toEqual([line(2.5, '후렴'), line(12, '첫 줄'), line(19.5, '후렴')]);
  });
  it('시간이 없으면 일반 가사로', () => {
    const r = parseLrc('첫 줄\n\n둘째 줄');
    expect(r.timed).toBe(false);
    expect(r.lines).toEqual([line(null, '첫 줄'), line(null, '둘째 줄')]);
  });
  it('쓰고 다시 읽으면 같다', () => {
    const lines = [line(1.23, 'a'), line(65.5, 'b'), line(null, 'skip')];
    expect(formatLrcTime(65.5)).toBe('01:05.50');
    const text = toLrc(lines, { title: 't' });
    expect(text).toBe('[ti:t]\n[00:01.23]a\n[01:05.50]b\n');
    expect(parseLrc(text).lines).toEqual(lines.slice(0, 2));
  });
});

describe('붙여넣기', () => {
  it('빈 줄은 빼거나, 간주 한 줄로 합친다', () => {
    expect(parsePlainLyrics(' a \n\n\nb\n')).toEqual([line(null, 'a'), line(null, 'b')]);
    expect(parsePlainLyrics('\na\n\n\nb\n\n', { keepBlank: true })).toEqual([line(null, 'a'), line(null, ''), line(null, 'b')]);
  });
  it('텍스트를 고쳐도 맞춘 시간은 남는다', () => {
    const old = [line(1, 'a'), line(2, 'b'), line(3, 'c')];
    expect(relinkLyricTimes(old, ['a', 'new', 'b', 'c'])).toEqual([line(1, 'a'), line(null, 'new'), line(2, 'b'), line(3, 'c')]);
    expect(relinkLyricTimes(old, ['a', 'c'])).toEqual([line(1, 'a'), line(3, 'c')]);
  });
});

describe('구간 배경 유지', () => {
  const bgA = { ...createDefaultSettings('x', 'lyrics').background, color: '#112233' };
  it('텍스트로 고쳐도 같은 줄의 배경이 남고 새 줄에는 없다', () => {
    const old = [{ ...line(1, 'a'), background: bgA }, line(2, 'b')];
    const r = relinkLyricTimes(old, ['a', 'new', 'b']);
    expect(r[0]!.background).toEqual(bgA);
    expect(r[1]!.background).toBeUndefined();
    expect(r[2]!.background).toBeUndefined();
  });
  it('줄을 옮겨도 배경은 시간과 함께 자리에 남고, 시간만 지워도 배경은 남는다', () => {
    const old = [{ ...line(1, 'a'), background: bgA }, line(2, 'b')];
    const moved = moveLyricText(old, 0, 1);
    expect(moved[0]).toMatchObject({ time: 1, text: 'b', background: bgA });
    expect(moved[1]!.background).toBeUndefined();
    expect(clearLyricTimesFrom(old, 0)[0]!.background).toEqual(bgA);
  });
});

describe('줄 편집', () => {
  it('줄을 옮기면 글자만 옮겨지고 시간은 자리에 남는다', () => {
    const lines = [line(1, 'a'), line(2, 'c'), line(3, 'b')];
    expect(moveLyricText(lines, 2, 1)).toEqual([line(1, 'a'), line(2, 'b'), line(3, 'c')]);
    expect(moveLyricText(lines, 0, 2)).toEqual([line(1, 'c'), line(2, 'b'), line(3, 'a')]);
    expect(moveLyricText(lines, 0, 5)).toEqual(lines);
  });
  it('중간부터 시간 지우기', () => {
    expect(clearLyricTimesFrom([line(1, 'a'), line(2, 'b'), line(3, 'c')], 1)).toEqual([line(1, 'a'), line(null, 'b'), line(null, 'c')]);
  });
});

describe('번역 가사', () => {
  it('.lrc 에서 같은 시각의 두 번째 줄은 번역, 쓸 때도 같은 모양', () => {
    const r = parseLrc('[00:01.00]Hello\n[00:01.00]안녕\n[00:03.00]World\n');
    expect(r.lines).toEqual([line(1, 'Hello', '안녕'), line(3, 'World')]);
    expect(toLrc(r.lines)).toBe('[00:01.00]Hello\n[00:01.00]안녕\n[00:03.00]World\n');
  });
  it('텍스트를 고치거나 줄을 옮겨도 번역은 원문을 따라간다', () => {
    const old = [line(1, 'a', '에이'), line(2, 'b', '비')];
    expect(relinkLyricTimes(old, ['b', 'a'])[0]).toEqual(line(2, 'b', '비'));
    expect(moveLyricText(old, 1, 0)).toEqual([line(1, 'b', '비'), line(2, 'a', '에이')]);
  });
});

describe('.lrc 원문·발음·번역', () => {
  it('같은 시각 3줄은 원문·발음·번역, 쓸 때도 같은 모양', () => {
    const r = parseLrc('[00:01.00]真面目に\n[00:01.00]마지메니\n[00:01.00]진지하게\n[00:03.00]Hello\n[00:03.00]안녕\n');
    expect(r.lines).toEqual([line(1, '真面目に', '진지하게', '마지메니'), line(3, 'Hello', '안녕')]);
    expect(toLrc(r.lines)).toBe('[00:01.00]真面目に\n[00:01.00]마지메니\n[00:01.00]진지하게\n[00:03.00]Hello\n[00:03.00]안녕\n');
  });
});
