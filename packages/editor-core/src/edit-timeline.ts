// 편집기 타임라인 (미리보기 아래 시간축)에서 쓰는 계산. 화면 그리기와 상관없는 순수 함수라 테스트로 확인한다.
// 시간은 모두 "영상 기준" 초 (가사 줄 time 은 원곡 기준이라 trimStart 를 뺀다).

import { lyricsBackgroundLine, type LyricLine, type ProjectDoc } from '@outpaly/shared';
import { frameSegments } from './lyrics.ts';
import { computeStarts, slotDuration, totalDuration } from './timeline.ts';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** 가사 줄을 끌어 옮길 때 앞뒤 줄과 최소한 이만큼 떨어지게 한다 (초) */
export const MIN_LYRIC_GAP = 0.05;

export interface LyricBlock {
  /** 가사 줄 번호 */
  index: number;
  /** 영상 기준 시작·끝 (끝 = 다음 시간 있는 줄의 시작, 마지막 줄은 영상 끝) */
  start: number;
  end: number;
  /** 빈 줄 (간주) */
  blank: boolean;
}

/** 시간을 맞춘 가사 줄을 시간축 블록으로. 목록 순서를 따르고, 영상 범위 밖 블록은 뺀다 */
export function lyricBlocks(lines: readonly LyricLine[], trimStart: number, total: number): LyricBlock[] {
  const timed = lines.map((l, index) => ({ l, index })).filter((x) => x.l.time !== null);
  const blocks: LyricBlock[] = [];
  timed.forEach(({ l, index }, k) => {
    const start = r3(l.time! - trimStart);
    const next = timed[k + 1];
    const end = next ? r3(Math.max(start, next.l.time! - trimStart)) : total;
    if (end <= 0 || start >= total) return;
    blocks.push({ index, start: Math.max(0, start), end: Math.min(total, end), blank: l.text.trim() === '' });
  });
  return blocks;
}

/**
 * index 번째 줄을 원곡 시각 time 으로 옮길 때 실제로 넣을 값: 목록에서 앞·뒤의 시간 있는 줄 사이로 제한하고 0.01초로 맞춘다.
 * (줄 순서가 시간 순서와 어긋나지 않게)
 */
export function clampLyricTime(lines: readonly LyricLine[], index: number, time: number): number {
  let lo = 0;
  let hi = Infinity;
  for (let i = index - 1; i >= 0; i--) {
    const t = lines[i]!.time;
    if (t !== null) {
      lo = t + MIN_LYRIC_GAP;
      break;
    }
  }
  for (let i = index + 1; i < lines.length; i++) {
    const t = lines[i]!.time;
    if (t !== null) {
      hi = t - MIN_LYRIC_GAP;
      break;
    }
  }
  if (hi < lo) return r2(lines[index]?.time ?? lo); // 앞뒤 줄이 너무 붙어 있으면 그대로
  return r2(Math.min(hi, Math.max(lo, time)));
}

export interface BackgroundSection {
  /**
   * 이 구간 배경의 주인. 가사 영상: 배경을 바꾼 줄 번호 (-1 = 프로젝트 배경). 플레이리스트: 곡 번호
   */
  owner: number;
  start: number;
  end: number;
}

/** 배경이 바뀌는 구간들 (영상 기준). 렌더러가 배경 영상을 나누는 것과 같은 규칙 */
export function backgroundSections(doc: Pick<ProjectDoc, 'kind' | 'tracks' | 'lyricsLayer' | 'background'>): BackgroundSection[] {
  if (doc.kind !== 'lyrics') {
    const starts = computeStarts(doc.tracks);
    return doc.tracks.map((t, i) => ({ owner: i, start: r3(starts[i] ?? 0), end: r3((starts[i] ?? 0) + slotDuration(t)) }));
  }
  const total = r3(totalDuration(doc.tracks));
  if (total <= 0) return [];
  const out: BackgroundSection[] = [];
  for (const seg of frameSegments(doc)) {
    const owner = lyricsBackgroundLine(doc, seg.current);
    const last = out[out.length - 1];
    if (last && last.owner === owner) last.end = r3(seg.start + seg.duration);
    else out.push({ owner, start: seg.start, end: r3(seg.start + seg.duration) });
  }
  if (out.length === 0) out.push({ owner: -1, start: 0, end: total });
  return out;
}

/** 소리 파형: 구간마다 가장 큰 진폭 (0~1). 여러 채널이면 가장 큰 값 */
export function waveformPeaks(channels: readonly Float32Array[], buckets: number): Float32Array {
  const out = new Float32Array(Math.max(0, buckets));
  const len = channels[0]?.length ?? 0;
  if (len === 0 || buckets <= 0) return out;
  const size = len / buckets;
  for (let b = 0; b < buckets; b++) {
    const from = Math.floor(b * size);
    const to = Math.max(from + 1, Math.floor((b + 1) * size));
    let peak = 0;
    for (const ch of channels) {
      for (let i = from; i < to && i < len; i++) {
        const v = Math.abs(ch[i]!);
        if (v > peak) peak = v;
      }
    }
    out[b] = Math.min(1, peak);
  }
  return out;
}

const TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200];
/** 눈금 간격(초): 눈금 사이가 minPx 픽셀 이상이 되는 가장 작은 간격 */
export function tickStep(pxPerSecond: number, minPx = 64): number {
  for (const s of TICK_STEPS) if (s * pxPerSecond >= minPx) return s;
  return TICK_STEPS[TICK_STEPS.length - 1]!;
}
