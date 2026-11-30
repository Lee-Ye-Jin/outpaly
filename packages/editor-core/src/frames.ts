// 영상 t 초에 무엇을 그릴지 (화면 상태). 미리보기와 렌더러가 같은 함수를 쓴다.
// 정지 화면은 그림 한 장으로 길게, 전환(가사 줄이 바뀌며 움직이는 동안)만 프레임마다 그린다.

import type { ProjectDoc } from '@outpaly/shared';
import { frameCurrentAt, frameSegments } from './lyrics.ts';

export interface FrameTransition {
  /** 전환 전 current */
  from: number;
  /** 0 → 1 (이징 전 직선 진행률) */
  progress: number;
}

export interface FrameState {
  current: number;
  transition: FrameTransition | null;
}

type Doc = Pick<ProjectDoc, 'kind' | 'tracks' | 'lyricsLayer'> & { songTransition?: ProjectDoc['songTransition'] };

/** 전환을 쓰는가와 그 길이 (초). 0 이면 전환 없음. 가사 영상: 가사 줄 전환, 플레이리스트: 곡 사이 화면 페이드 */
export function transitionSeconds(doc: Doc): number {
  if (doc.kind !== 'lyrics') return doc.songTransition?.video ?? 0;
  if (!doc.lyricsLayer.visible) return 0;
  const ly = doc.lyricsLayer;
  return ly.transition === 'none' ? 0 : ly.transitionDuration;
}

/** 영상 t 초의 화면 상태 */
export function frameStateAt(doc: Doc, t: number): FrameState {
  const current = frameCurrentAt(doc, t);
  const T = transitionSeconds(doc);
  if (T <= 0) return { current, transition: null };
  // 지금 구간이 시작한 지 T 초 안이면 전환 중 (앞 구간이 짧으면 그 길이까지만)
  const segs = frameSegments(doc);
  for (let i = segs.length - 1; i > 0; i--) {
    const s = segs[i]!;
    if (t < s.start) continue;
    const len = Math.min(T, s.duration);
    if (t - s.start < len) return { current, transition: { from: segs[i - 1]!.current, progress: (t - s.start) / len } };
    break;
  }
  return { current, transition: null };
}

export interface PlannedFrame {
  start: number;
  duration: number;
  state: FrameState;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * 렌더러가 그릴 그림 목록. 길이의 합 = 영상 길이.
 * 전환이 있으면 각 구간 앞부분을 1/fps 초짜리 프레임 여러 장(progress = 1/n … n/n)으로 나눈다.
 */
export function renderPlan(doc: Doc, fps: number): PlannedFrame[] {
  const segs = frameSegments(doc);
  const T = transitionSeconds(doc);
  const out: PlannedFrame[] = [];
  segs.forEach((s, i) => {
    let start = s.start;
    const end = r3(s.start + s.duration);
    if (T > 0 && i > 0) {
      const n = Math.max(1, Math.min(Math.round(T * fps), Math.floor(s.duration * fps)));
      const step = 1 / fps;
      for (let k = 1; k <= n && start < end - 1e-6; k++) {
        const d = r3(Math.min(step, end - start));
        out.push({
          start: r3(start),
          duration: d,
          state: { current: s.current, transition: k < n ? { from: segs[i - 1]!.current, progress: k / n } : null }
        });
        start = r3(start + d);
      }
    }
    if (end - start > 1e-6) out.push({ start: r3(start), duration: r3(end - start), state: { current: s.current, transition: null } });
  });
  // 같은 정지 화면이 이어지면 합친다
  const merged: PlannedFrame[] = [];
  for (const f of out) {
    const prev = merged[merged.length - 1];
    if (prev && !prev.state.transition && !f.state.transition && prev.state.current === f.state.current)
      prev.duration = r3(prev.duration + f.duration);
    else merged.push({ ...f });
  }
  return merged;
}

/** 전환 움직임 (처음엔 빠르게, 끝에서 부드럽게 멈춤) */
export const easeOutCubic = (p: number) => 1 - (1 - Math.max(0, Math.min(1, p))) ** 3;
