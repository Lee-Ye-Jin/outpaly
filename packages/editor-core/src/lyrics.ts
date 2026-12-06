// 가사 영상의 시간 계산과 .lrc 변환. 편집기 미리보기·싱크 도구·렌더러가 모두 이 함수만 쓴다.
// 가사 시간은 "원곡 기준" 초다 (.lrc 와 같음). 영상 시간 = 원곡 시간 - 곡 시작 지점(trimStart).

import { MAX_LYRIC_LINES, type LyricLine, type ProjectDoc } from '@outpaly/shared';
import { computeStarts, slotDuration, totalDuration } from './timeline.ts';

/**
 * 원곡 기준 time 에 화면에 띄울 줄 번호. 첫 줄 전(전주)이면 -1.
 * 목록 순서대로 보고, 시간이 정해진 줄 중 time 이하인 마지막 줄을 고른다 (시간이 없는 줄은 건너뛴다)
 */
export function activeLyricIndex(lines: readonly LyricLine[], time: number): number {
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]!.time;
    if (t !== null && t <= time + 1e-6) active = i;
  }
  return active;
}

/** 앞 줄보다 시간이 이른 줄 (싱크가 꼬인 곳). 편집기에서 빨갛게 표시한다 */
export function outOfOrderLines(lines: readonly LyricLine[]): Set<number> {
  const bad = new Set<number>();
  let last = -Infinity;
  lines.forEach((l, i) => {
    if (l.time === null) return;
    if (l.time < last) bad.add(i);
    else last = l.time;
  });
  return bad;
}

/** 영상 한 구간 동안 같은 그림. current = 강조할 곡 번호(플레이리스트) 또는 가사 줄 번호(가사 영상) */
export interface FrameSegment {
  start: number;
  duration: number;
  current: number;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * 영상을 그림이 바뀌는 지점마다 나눈다. 렌더러는 구간마다 PNG 한 장을 만든다.
 * - 플레이리스트: 곡마다
 * - 가사 영상: 화면에 띄울 가사 줄이 바뀔 때마다
 */
export function frameSegments(doc: Pick<ProjectDoc, 'kind' | 'tracks' | 'lyricsLayer'>): FrameSegment[] {
  const total = r3(totalDuration(doc.tracks));
  if (doc.kind !== 'lyrics') {
    const starts = computeStarts(doc.tracks);
    return doc.tracks.map((t, i) => ({ start: r3(starts[i] ?? 0), duration: r3(slotDuration(t)), current: i }));
  }
  const track = doc.tracks[0];
  if (!track || total <= 0) return [];
  const lines = doc.lyricsLayer.visible ? doc.lyricsLayer.lines : [];
  // 줄이 바뀌는 영상 시각들 (영상 범위 안에 있는 것만)
  const cuts = new Set<number>([0]);
  for (const l of lines) {
    if (l.time === null) continue;
    const v = r3(l.time - track.trimStart);
    if (v > 0 && v < total) cuts.add(v);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const segs: FrameSegment[] = [];
  points.forEach((start, i) => {
    const end = points[i + 1] ?? total;
    const current = activeLyricIndex(lines, start + track.trimStart);
    const prev = segs[segs.length - 1];
    // 같은 줄이 이어지면 (시간이 같은 줄, 뒤로 간 줄) 한 구간으로 합친다
    if (prev && prev.current === current) prev.duration = r3(end - prev.start);
    else segs.push({ start, duration: r3(end - start), current });
  });
  return segs;
}

/** 영상 시각 t 의 current (미리보기용). frameSegments 와 같은 규칙 */
export function frameCurrentAt(doc: Pick<ProjectDoc, 'kind' | 'tracks' | 'lyricsLayer'>, t: number): number {
  if (doc.kind === 'lyrics') {
    const track = doc.tracks[0];
    if (!track || !doc.lyricsLayer.visible) return -1;
    return activeLyricIndex(doc.lyricsLayer.lines, t + track.trimStart);
  }
  const starts = computeStarts(doc.tracks);
  for (let i = starts.length - 1; i >= 0; i--) if (t >= (starts[i] ?? 0)) return i;
  return doc.tracks.length ? 0 : -1;
}

// ---------- 붙여넣기 · .lrc ----------

/** 붙여넣은 가사 → 줄 목록. 앞뒤 공백을 지우고 빈 줄은 뺀다 (keepBlank 면 빈 줄 = 간주, 화면을 비운다) */
export function parsePlainLyrics(text: string, opts: { keepBlank?: boolean } = {}): LyricLine[] {
  const rows = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((s) => s.trim().slice(0, 200));
  const out: LyricLine[] = [];
  for (const r of rows) {
    if (!r && !opts.keepBlank) continue;
    // 빈 줄이 연달아 있으면 하나만
    if (!r && out.length > 0 && out[out.length - 1]!.text === '') continue;
    out.push({ time: null, text: r, pronunciation: '', translation: '' });
  }
  while (out.length && out[0]!.text === '') out.shift();
  while (out.length && out[out.length - 1]!.text === '') out.pop();
  return out.slice(0, MAX_LYRIC_LINES);
}

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

export interface LrcResult {
  lines: LyricLine[];
  title: string | null;
  artist: string | null;
  /** 시간이 붙은 줄이 하나라도 있었는가 (없으면 일반 가사 텍스트) */
  timed: boolean;
}

/**
 * .lrc 읽기. [mm:ss.xx]가사, 한 줄에 여러 시각([00:12.00][01:30.00]후렴), [offset:±ms], [ti:], [ar:] 를 읽는다.
 * 단어별 시각(<mm:ss.xx>)은 지운다. 시간 순으로 정렬한다.
 */
export function parseLrc(text: string): LrcResult {
  let offset = 0;
  let title: string | null = null;
  let artist: string | null = null;
  const timedLines: { time: number; text: string; order: number }[] = [];
  const plain: string[] = [];
  let order = 0;

  for (const raw of text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    const meta = /^\[(ti|ar|offset|al|by|length|re|ve|au):(.*)\]$/i.exec(line);
    if (meta) {
      const key = meta[1]!.toLowerCase();
      const value = meta[2]!.trim();
      if (key === 'offset' && /^[+-]?\d+$/.test(value)) offset = Number(value) / 1000;
      if (key === 'ti' && value) title = value.slice(0, 200);
      if (key === 'ar' && value) artist = value.slice(0, 200);
      continue;
    }
    const times: number[] = [];
    TIME_TAG.lastIndex = 0;
    let m: RegExpExecArray | null;
    let rest = line;
    while ((m = TIME_TAG.exec(line))) {
      const frac = m[3] ? Number(m[3]) / 10 ** m[3].length : 0;
      times.push(Number(m[1]) * 60 + Number(m[2]) + frac);
    }
    if (times.length > 0) {
      rest = line
        .replace(TIME_TAG, '')
        .replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '')
        .trim()
        .slice(0, 200);
      // [offset] 는 "가사를 이만큼 일찍(+) 띄워라" 라는 뜻
      for (const t of times) timedLines.push({ time: Math.max(0, Math.round((t - offset) * 100) / 100), text: rest, order: order++ });
    } else if (line && !/^\[[^\]]*\]$/.test(line)) {
      plain.push(line);
    }
  }

  if (timedLines.length === 0) {
    return { lines: parsePlainLyrics(plain.join('\n')), title, artist, timed: false };
  }
  timedLines.sort((a, b) => a.time - b.time || a.order - b.order);
  return {
    lines: mergeTranslations(timedLines).slice(0, MAX_LYRIC_LINES),
    title,
    artist,
    timed: true
  };
}

/**
 * 같은 시각의 줄 묶음: 2줄이면 원문·번역, 3줄이면 원문·발음·번역 (흔히 쓰는 .lrc 방식).
 * 4줄 이상이면 3줄씩 끊고 나머지는 따로 둔다
 */
function mergeTranslations(sorted: readonly { time: number; text: string }[]): LyricLine[] {
  const groups: { time: number; texts: string[] }[] = [];
  for (const l of sorted) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g.time - l.time) < 0.005 && g.texts.length < 3 && l.text) g.texts.push(l.text);
    else groups.push({ time: l.time, texts: [l.text] });
  }
  return groups.map(({ time, texts: [text = '', a = '', b] }) =>
    b !== undefined ? { time, text, pronunciation: a, translation: b } : { time, text, pronunciation: '', translation: a }
  );
}

/** .lrc 형식 시각: 75.5 → "01:15.50" */
export function formatLrcTime(sec: number): string {
  const cs = Math.round(Math.max(0, sec) * 100);
  const m = Math.floor(cs / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}

/** 편집기 표시용: 75.5 → "1:15.50" */
export function formatLyricTime(sec: number): string {
  const cs = Math.round(Math.max(0, sec) * 100);
  const m = Math.floor(cs / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${m}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}

/** .lrc 쓰기. 시간이 없는 줄은 뺀다 (.lrc 에는 시간 없는 줄을 둘 곳이 없다) */
export function toLrc(lines: readonly LyricLine[], meta: { title?: string; artist?: string } = {}): string {
  const out: string[] = [];
  if (meta.title) out.push(`[ti:${meta.title}]`);
  if (meta.artist) out.push(`[ar:${meta.artist}]`);
  for (const l of lines) {
    if (l.time === null) continue;
    out.push(`[${formatLrcTime(l.time)}]${l.text}`);
    // 같은 시각의 다음 줄들: 발음이 있으면 원문·발음·번역 3줄, 없으면 원문·번역 2줄 (흔히 쓰는 .lrc 방식).
    // 발음만 있고 번역이 없으면 다시 읽을 때 번역으로 읽힌다 (.lrc 로는 구분할 방법이 없다)
    if (l.pronunciation) out.push(`[${formatLrcTime(l.time)}]${l.pronunciation}`);
    if (l.translation) out.push(`[${formatLrcTime(l.time)}]${l.translation}`);
  }
  return out.join('\n') + '\n';
}

/**
 * 가사 텍스트를 고쳤을 때 이미 맞춘 시간을 최대한 살린다.
 * 예전 줄과 새 줄을 글자 그대로 비교해 (LCS) 같은 줄에는 예전 시간을, 새로 생긴 줄은 시간 없음으로.
 */
export function relinkLyricTimes(oldLines: readonly LyricLine[], newTexts: readonly string[]): LyricLine[] {
  const a = oldLines.map((l) => l.text);
  const n = a.length;
  const m = newTexts.length;
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === newTexts[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const out: LyricLine[] = newTexts.map((text) => ({ time: null, text, pronunciation: '', translation: '' }));
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === newTexts[j]) {
      out[j]!.time = oldLines[i]!.time;
      out[j]!.pronunciation = oldLines[i]!.pronunciation;
      out[j]!.translation = oldLines[i]!.translation;
      // 구간 배경은 시간과 함께 남긴다
      if (oldLines[i]!.background) out[j]!.background = oldLines[i]!.background;
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i++;
    else j++;
  }
  return out;
}

/**
 * 줄 순서 바꾸기: 가사 글자만 옮기고 시간은 자리에 남긴다.
 * 싱크는 "노래에서 n번째로 부른 순간"에 맞춘 것이라, 글자 순서를 고쳐도 그 순간들은 그대로여야 하기 때문
 */
export function moveLyricText(lines: readonly LyricLine[], from: number, to: number): LyricLine[] {
  if (from === to || from < 0 || to < 0 || from >= lines.length || to >= lines.length) return [...lines];
  // 발음·번역은 원문과 함께 옮긴다
  const texts = lines.map((l) => ({ text: l.text, pronunciation: l.pronunciation, translation: l.translation }));
  const [moved] = texts.splice(from, 1);
  texts.splice(to, 0, moved!);
  // 시간과 구간 배경은 자리에 남는다 (l 을 그대로 펼친다)
  return lines.map((l, i) => ({ ...l, ...texts[i]! }));
}

/** i 번째 줄부터 끝까지 시간을 지운다 (중간부터 다시 맞출 때) */
export function clearLyricTimesFrom(lines: readonly LyricLine[], from: number): LyricLine[] {
  return lines.map((l, i) => (i >= from ? { ...l, time: null } : l));
}
