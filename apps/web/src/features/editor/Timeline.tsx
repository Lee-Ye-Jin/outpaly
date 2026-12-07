// 미리보기 아래 타임라인: 눈금자 + 파형·가사·배경(가사 영상) 또는 곡·배경(플레이리스트)
// 시간은 모두 영상 기준 초. 가사 줄 time 은 원곡 기준이라 trimStart 를 더하고 뺀다.
// 가사 편집은 LyricsPanel 의 되돌리기 기록에 쌓이도록 apiRef.change 로만 한다.

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { effectiveBackground, type LyricLine, type ProjectDoc, type ProjectTrackDoc } from '@outpaly/shared';
import {
  activeLyricIndex,
  backgroundSections,
  clampLyricTime,
  computeStarts,
  formatTime,
  lyricBlocks,
  playedDuration,
  slotDuration,
  tickStep,
  totalDuration,
  waveformPeaks
} from '@outpaly/editor-core';
import { tracksApi } from '../../services/tracks-api.ts';
import type { LyricsPanelApi } from './LyricsPanel.tsx';
import { SectionBackgroundDialog } from './SectionBackgroundDialog.tsx';

interface Props {
  /** 미리보기 문서 (배경 구간 계산용) */
  doc: ProjectDoc;
  lyricsMode: boolean;
  /** 실제 가사 줄 (예시 가사 아님) */
  lines: LyricLine[];
  tracks: ProjectTrackDoc[];
  time: number;
  playing: boolean;
  /** 지금 재생 중인 곡 번호 */
  index: number;
  onSeek: (t: number) => void;
  onSelectTrack: (id: string) => void;
  apiRef: RefObject<LyricsPanelApi | null>;
}

const MAX_PPS = 200;
const ZOOM_STEP = 1.6;
const MAX_WAVE_SECONDS = 20 * 60;
const WAVE_BUCKETS = 4000;
const LABEL_W = 'w-9';

export function Timeline(p: Props) {
  const total = totalDuration(p.tracks);
  if (p.tracks.length === 0 || !(total > 0)) return null;
  return <TimelineInner {...p} total={total} />;
}

function textOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#fff';
  const n = parseInt(m[1]!, 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150 ? '#111' : '#fff';
}

// ---------- 파형 ----------
const peaksCache = new Map<string, Float32Array | 'error'>();
const peaksPending = new Map<string, Promise<void>>();

async function decodePeaks(trackId: string): Promise<Float32Array | 'error'> {
  let ctx: AudioContext | null = null;
  try {
    const res = await fetch(tracksApi.streamUrl(trackId));
    if (!res.ok) return 'error';
    const buf = await res.arrayBuffer();
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return 'error';
    ctx = new Ctor();
    const audio = await ctx.decodeAudioData(buf);
    const channels: Float32Array[] = [];
    for (let c = 0; c < audio.numberOfChannels; c++) channels.push(audio.getChannelData(c));
    // 소리가 작은 곡도 보이게 곡에서 가장 큰 값을 1로 맞춘다 (모양만 보는 용도)
    const peaks = waveformPeaks(channels, WAVE_BUCKETS);
    const max = peaks.reduce((m, v) => (v > m ? v : m), 0);
    if (max > 0.001) for (let i = 0; i < peaks.length; i++) peaks[i] = peaks[i]! / max;
    return peaks;
  } catch {
    return 'error';
  } finally {
    void ctx?.close().catch(() => undefined);
  }
}

/** 곡 하나의 파형 (곡마다 한 번만 풀어서 기억해 둔다). 아직·실패면 null */
function useWaveform(trackId: string | undefined, sourceDuration: number): Float32Array | null {
  const [, rerender] = useState(0);
  useEffect(() => {
    if (!trackId || sourceDuration > MAX_WAVE_SECONDS || peaksCache.has(trackId)) return;
    let live = true;
    let job = peaksPending.get(trackId);
    if (!job) {
      job = decodePeaks(trackId).then((r) => {
        peaksCache.set(trackId, r);
        peaksPending.delete(trackId);
      });
      peaksPending.set(trackId, job);
    }
    void job.then(() => live && rerender((n) => n + 1));
    return () => {
      live = false;
    };
  }, [trackId, sourceDuration]);
  const v = trackId ? peaksCache.get(trackId) : undefined;
  return v && v !== 'error' ? v : null;
}

function WaveCanvas(props: { peaks: Float32Array | null; sourceDuration: number; trimStart: number; pps: number; scrollLeft: number; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { peaks, sourceDuration, trimStart, pps, scrollLeft, width, height } = props;
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.max(1, Math.round(width * dpr));
    cv.height = Math.round(height * dpr);
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    if (!peaks || sourceDuration <= 0) return;
    g.fillStyle = 'rgba(255,138,92,0.75)';
    const n = peaks.length;
    const mid = height / 2;
    for (let x = 0; x < width; x++) {
      const s0 = (scrollLeft + x) / pps + trimStart;
      const s1 = (scrollLeft + x + 1) / pps + trimStart;
      if (s1 < 0 || s0 > sourceDuration) continue;
      const b0 = Math.max(0, Math.floor((s0 / sourceDuration) * n));
      const b1 = Math.min(n - 1, Math.max(b0, Math.floor((s1 / sourceDuration) * n)));
      let amp = 0;
      for (let b = b0; b <= b1; b++) if (peaks[b]! > amp) amp = peaks[b]!;
      const h = Math.max(1, amp * (height - 4));
      g.fillRect(x, mid - h / 2, 1, h);
    }
  }, [peaks, sourceDuration, trimStart, pps, scrollLeft, width, height]);
  return <canvas ref={ref} aria-hidden style={{ width, height }} className="sticky left-0 block" />;
}

// ---------- 가사 블록 ----------
const LyricBlockButton = memo(function LyricBlockButton(props: {
  index: number;
  start: number;
  end: number;
  blank: boolean;
  text: string;
  pps: number;
  active: boolean;
  onBegin: (index: number) => void;
  onDrag: (seconds: number) => void;
  onEnd: () => void;
  onSeek: (t: number) => void;
  onNudge: (index: number, d: number) => void;
}) {
  const { index, start, end, blank, text, pps, active } = props;
  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  const left = start * pps;
  const width = Math.max(3, (end - start) * pps - 1);
  const shown = blank ? '간주' : text;
  return (
    <button
      type="button"
      aria-label={`${index + 1}번 줄 ${blank ? '간주' : `"${text}"`} ${formatTime(start)} (끌거나 좌우 화살표로 시간 옮기기)`}
      title={`${index + 1}번 줄 · ${formatTime(start)}${blank ? ' · 간주' : ''}`}
      style={{ left, width, touchAction: 'none' }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, moved: false };
        props.onBegin(index);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (!d.moved && Math.abs(dx) < 4) return;
        d.moved = true;
        props.onDrag(dx / pps);
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        props.onEnd();
        if (d && !d.moved) props.onSeek(start);
      }}
      onPointerCancel={() => {
        drag.current = null;
        props.onEnd();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.detail === 0) props.onSeek(start); // 키보드 Enter·Space
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          props.onNudge(index, (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.5 : 0.05));
        }
      }}
      className={`absolute inset-y-0.5 cursor-grab overflow-hidden rounded px-1.5 text-left text-[11px] leading-7 whitespace-nowrap active:cursor-grabbing ${
        active ? 'bg-accent font-semibold text-accent-ink' : blank ? 'bg-panel-2 text-text-3 italic' : 'bg-line text-text'
      } hover:brightness-125 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white`}
    >
      {width > 14 ? shown : ''}
    </button>
  );
});

// ---------- 본체 ----------
function TimelineInner(p: Props & { total: number }) {
  const { total, doc, lyricsMode, lines, tracks, time, playing, apiRef } = p;
  const trimStart = lyricsMode ? (tracks[0]?.trimStart ?? 0) : 0;
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null); // null = 전체 보기
  const [bgEdit, setBgEdit] = useState<number | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const seeking = useRef(false);
  const anchor = useRef<number | null>(null);

  const viewW = width || 600;
  const fit = viewW / total;
  // 핸드폰(좁은 칸)의 가사 영상: 전체를 한 화면에 넣으면 가사 블록이 너무 좁아 글자가 안 보인다 → 처음에는 20초 정도가 보이게
  const autoZoomed = useRef(false);
  useEffect(() => {
    if (autoZoomed.current || !lyricsMode || viewW <= 0 || viewW >= 600 || total <= 30) return;
    autoZoomed.current = true;
    setZoom(viewW / 20);
  }, [lyricsMode, viewW, total]);
  const pps = Math.min(Math.max(fit, zoom ?? fit), Math.max(MAX_PPS, fit));
  const contentW = Math.max(viewW, Math.ceil(total * pps));

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 확대·축소해도 보던 가운데 시각이 그대로 가운데에 있게
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (anchor.current !== null) {
      el.scrollLeft = Math.max(0, anchor.current * pps - el.clientWidth / 2);
      anchor.current = null;
    }
    setScrollLeft(el.scrollLeft);
  }, [pps]);

  const rafRef = useRef(0);
  const onScroll = () => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      if (scrollRef.current) setScrollLeft(scrollRef.current.scrollLeft);
    });
  };
  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  function zoomTo(next: number | null) {
    const el = scrollRef.current;
    if (el) anchor.current = (el.scrollLeft + el.clientWidth / 2) / pps;
    if (next === null || next <= fit * 1.01) {
      anchor.current = null;
      setZoom(null);
    } else setZoom(Math.min(MAX_PPS, next));
  }

  // 재생 중 재생선이 보이는 곳을 벗어나면 따라간다
  const dragRef = useRef<{ index: number; lines: LyricLine[]; time: number } | null>(null);
  useEffect(() => {
    if (!playing || seeking.current || dragRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    const x = time * pps;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 8) el.scrollLeft = Math.max(0, x - el.clientWidth * 0.2);
  }, [time, playing, pps]);

  useEffect(() => {
    if (!hint) return;
    const id = setTimeout(() => setHint(null), 4000);
    return () => clearTimeout(id);
  }, [hint]);

  const { onSeek } = p;
  const seekAtClientX = useCallback(
    (clientX: number) => {
      const rect = contentRef.current?.getBoundingClientRect();
      if (!rect) return;
      onSeek(Math.min(Math.max(0, (clientX - rect.left) / pps), Math.max(0, total - 0.01)));
    },
    [onSeek, pps, total]
  );

  // ---------- 가사 편집 ----------
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const trimRef = useRef(trimStart);
  trimRef.current = trimStart;
  const totalRef = useRef(total);
  totalRef.current = total;

  const beginDrag = useCallback((index: number) => {
    const ls = linesRef.current;
    const t = ls[index]?.time;
    dragRef.current = t == null ? null : { index, lines: ls, time: t };
  }, []);
  const endDrag = useCallback(() => {
    dragRef.current = null;
  }, []);
  const dragTo = useCallback(
    (dx: number) => {
      const d = dragRef.current;
      const api = apiRef.current;
      if (!d || !api) return;
      let raw = d.time + dx;
      // 영상 구간 안에서 시작했다면 구간 밖으로 끌어내지 않는다 (블록이 사라지지 않게)
      const lo = trimRef.current;
      const hi = lo + totalRef.current - 0.05;
      if (d.time >= lo && d.time <= hi) raw = Math.min(hi, Math.max(lo, raw));
      const next = clampLyricTime(d.lines, d.index, raw);
      if (next === linesRef.current[d.index]?.time) return;
      api.change(
        d.lines.map((l, k) => (k === d.index ? { ...l, time: next } : l)),
        { coalesce: `timeline-${d.index}` }
      );
    },
    [apiRef]
  );
  const nudge = useCallback(
    (index: number, delta: number) => {
      const ls = linesRef.current;
      const t = ls[index]?.time;
      const api = apiRef.current;
      if (t == null || !api) return;
      const next = clampLyricTime(ls, index, t + delta);
      if (next === t) return;
      api.change(
        ls.map((l, k) => (k === index ? { ...l, time: next } : l)),
        { coalesce: `timeline-${index}` }
      );
    },
    [apiRef]
  );

  const blocks = useMemo(() => (lyricsMode ? lyricBlocks(lines, trimStart, total) : []), [lyricsMode, lines, trimStart, total]);
  const activeLine = lyricsMode ? activeLyricIndex(lines, time + trimStart) : -1;
  const sections = useMemo(() => backgroundSections(doc), [doc]);
  const starts = useMemo(() => computeStarts(tracks), [tracks]);
  const hasTimed = lines.some((l) => l.time !== null);

  const addBgAtPlayhead = () => {
    const api = apiRef.current;
    const ls = linesRef.current;
    if (!api) return;
    let i = activeLyricIndex(ls, time + trimStart);
    if (i < 0) i = ls.findIndex((l) => l.time !== null && l.time >= time + trimStart);
    if (i < 0) return;
    if (!ls[i]!.background) {
      const cur = effectiveBackground(doc, i);
      api.change(ls.map((l, k) => (k === i ? { ...l, background: { ...cur } } : l)));
    }
    setBgEdit(i);
  };

  const bgLine = bgEdit !== null ? lines[bgEdit] : undefined;
  const editBg = (patch: Partial<NonNullable<LyricLine['background']>>) => {
    const i = bgEdit;
    const cur = i !== null ? linesRef.current[i]?.background : null;
    if (i === null || !cur) return;
    apiRef.current?.change(
      linesRef.current.map((l, k) => (k === i ? { ...l, background: { ...cur, ...patch } } : l)),
      { coalesce: `bg-${i}` }
    );
  };
  const clearBg = () => {
    const i = bgEdit;
    if (i !== null) apiRef.current?.change(linesRef.current.map((l, k) => (k === i ? { ...l, background: null } : l)));
    setBgEdit(null);
  };

  // ---------- 눈금 ----------
  const step = tickStep(pps);
  const ticks: number[] = [];
  const first = Math.floor(Math.max(0, scrollLeft - 80) / pps / step) * step;
  for (let t = first; t <= total && t * pps <= scrollLeft + viewW + 80; t += step) ticks.push(t);

  const peaks = useWaveform(lyricsMode ? tracks[0]?.trackId : undefined, tracks[0]?.sourceDuration ?? 0);

  const laneCls = 'relative mt-1 rounded bg-panel-2';
  const btn = 'flex min-h-10 min-w-10 lg:min-h-8 lg:min-w-8 items-center justify-center rounded-md border border-line-strong px-2 text-xs text-text-2 hover:bg-panel-2 hover:text-text';

  return (
    <div className="flex w-full flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        {/* 핸드폰에서는 접었다 펴는 칸 제목이 이미 '타임라인'이라 감춘다 */}
        <span className="hidden text-xs font-semibold text-text-2 lg:inline">타임라인</span>
        <span className="flex-1" />
        {lyricsMode && (
          <button
            type="button"
            disabled={!hasTimed}
            onClick={addBgAtPlayhead}
            title={hasTimed ? '지금 재생 위치의 가사 줄부터 배경을 바꿔요' : '가사 싱크를 먼저 맞춰 주세요'}
            className={btn}
          >
            <span className="whitespace-nowrap lg:hidden">+ 여기부터 배경</span>
            <span className="hidden whitespace-nowrap lg:inline">+ 재생 위치부터 배경 바꾸기</span>
          </button>
        )}
        <button type="button" onClick={() => zoomTo(pps / ZOOM_STEP)} aria-label="축소" title="축소" disabled={pps <= fit * 1.01} className={`${btn} disabled:opacity-40`}>
          −
        </button>
        <button type="button" onClick={() => zoomTo(pps * ZOOM_STEP)} aria-label="확대" title="확대" disabled={pps >= MAX_PPS} className={`${btn} disabled:opacity-40`}>
          +
        </button>
        <button type="button" onClick={() => zoomTo(null)} disabled={zoom === null} className={`${btn} disabled:opacity-40`}>
          <span className="whitespace-nowrap">전체</span>
          <span className="hidden whitespace-nowrap lg:inline">&nbsp;보기</span>
        </button>
      </div>
      {hint && (
        <p role="status" className="text-xs text-text-3">
          {hint}
        </p>
      )}

      <div className="flex">
        {/* 줄 이름 (왼쪽에 고정) */}
        <div aria-hidden className={`${LABEL_W} shrink-0 pr-1 text-[10px] leading-none text-text-3`}>
          <div className="h-6" />
          {lyricsMode ? (
            <>
              <div className="mt-1 flex h-10 items-center">파형</div>
              <div className="mt-1 flex h-9 items-center">가사</div>
              <div className="mt-1 flex h-8 items-center">배경</div>
            </>
          ) : (
            <>
              <div className="mt-1 flex h-9 items-center">곡</div>
              <div className="mt-1 flex h-8 items-center">배경</div>
            </>
          )}
        </div>

        <div ref={scrollRef} onScroll={onScroll} className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden pb-1">
          <div ref={contentRef} className="relative" style={{ width: contentW }}>
            {/* 눈금자: 누르고 끌면 그 위치로 이동 */}
            <div
              role="slider"
              aria-label="재생 위치"
              aria-valuemin={0}
              aria-valuemax={Math.round(total)}
              aria-valuenow={Math.round(time)}
              aria-valuetext={formatTime(time)}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  onSeek(Math.min(Math.max(0, time + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1)), total));
                }
              }}
              onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
                if (e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                seeking.current = true;
                seekAtClientX(e.clientX);
              }}
              onPointerMove={(e) => seeking.current && seekAtClientX(e.clientX)}
              onPointerUp={() => (seeking.current = false)}
              onPointerCancel={() => (seeking.current = false)}
              style={{ touchAction: 'none' }}
              className="relative h-6 cursor-pointer overflow-hidden rounded bg-panel-2"
            >
              {ticks.map((t) => (
                <div key={t} aria-hidden className="pointer-events-none absolute inset-y-0 border-l border-line-strong pl-1 text-[10px] leading-6 text-text-3 tabular-nums" style={{ left: t * pps }}>
                  {formatTime(t)}
                </div>
              ))}
            </div>

            {lyricsMode ? (
              <>
                <div role="group" aria-label="소리 파형" className={`${laneCls} h-10`} onClick={(e) => seekAtClientX(e.clientX)}>
                  <WaveCanvas
                    peaks={peaks}
                    sourceDuration={tracks[0]?.sourceDuration ?? 0}
                    trimStart={trimStart}
                    pps={pps}
                    scrollLeft={scrollLeft}
                    width={viewW}
                    height={40}
                  />
                </div>
                <div role="group" aria-label="가사 줄 (끌어서 시간 옮기기)" className={`${laneCls} h-9`} onClick={(e) => seekAtClientX(e.clientX)}>
                  {blocks.map((b) => (
                    <LyricBlockButton
                      key={b.index}
                      index={b.index}
                      start={b.start}
                      end={b.end}
                      blank={b.blank}
                      text={lines[b.index]?.text ?? ''}
                      pps={pps}
                      active={b.index === activeLine}
                      onBegin={beginDrag}
                      onDrag={dragTo}
                      onEnd={endDrag}
                      onSeek={onSeek}
                      onNudge={nudge}
                    />
                  ))}
                </div>
              </>
            ) : (
              <div role="group" aria-label="곡" className={`${laneCls} h-9`} onClick={(e) => seekAtClientX(e.clientX)}>
                {tracks.map((t, i) => {
                  const s = starts[i] ?? 0;
                  const slot = slotDuration(t);
                  const played = playedDuration(t);
                  return (
                    <div key={t.id} className="absolute inset-y-0.5 overflow-hidden rounded bg-panel-2" style={{ left: s * pps, width: Math.max(3, slot * pps - 1) }}>
                      <button
                        type="button"
                        aria-label={`${i + 1}번 ${t.displayTitle} (${formatTime(s)}) 로 이동`}
                        title={`${i + 1}. ${t.displayTitle}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          p.onSelectTrack(t.id);
                        }}
                        style={{ width: Math.max(3, played * pps - 1) }}
                        className={`block h-full overflow-hidden rounded px-1.5 text-left text-[11px] whitespace-nowrap hover:brightness-125 ${
                          i === p.index ? 'bg-accent font-semibold text-accent-ink' : i % 2 ? 'bg-panel-2 text-text' : 'bg-line text-text'
                        }`}
                      >
                        {played * pps > 24 ? `${i + 1}. ${t.displayTitle}` : ''}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div role="group" aria-label="배경이 바뀌는 구간" className={`${laneCls} h-8`} onClick={(e) => seekAtClientX(e.clientX)}>
              {sections.map((s) => {
                const bg = effectiveBackground(doc, s.owner);
                const kind = bg.videoAssetId ? ' · 영상' : bg.assetId ? ' · 이미지' : '';
                const label = lyricsMode
                  ? s.owner < 0
                    ? '기본 배경'
                    : `${s.owner + 1}번 줄부터${kind}`
                  : tracks[s.owner]?.background
                    ? `곡 배경${kind}`
                    : '기본';
                const style = { left: s.start * pps, width: Math.max(3, (s.end - s.start) * pps - 1), backgroundColor: bg.color, color: textOn(bg.color) };
                const cls = 'absolute inset-y-0.5 overflow-hidden rounded border border-line-strong px-1.5 text-left text-[11px] leading-6 whitespace-nowrap';
                const editable = lyricsMode && s.owner >= 0;
                return lyricsMode ? (
                  <button
                    key={`${s.owner}-${s.start}`}
                    type="button"
                    aria-label={`${label} (${formatTime(s.start)})${editable ? ' 편집' : ''}`}
                    title={editable ? `${label} · 눌러서 편집` : label}
                    style={style}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (editable) setBgEdit(s.owner);
                      else setHint('기본 배경은 디자인 탭에서 바꿔요.');
                    }}
                    className={`${cls} hover:brightness-110`}
                  >
                    {label}
                  </button>
                ) : (
                  <div key={`${s.owner}-${s.start}`} title={label} style={style} className={cls}>
                    {label}
                  </div>
                );
              })}
            </div>

            {/* 재생선 */}
            <div aria-hidden className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-text shadow-[0_0_0_1px_var(--color-panel)]" style={{ left: Math.min(time, total) * pps - 1 }} />
          </div>
        </div>
      </div>

      {lyricsMode && (
        <SectionBackgroundDialog
          line={bgLine?.background ? bgLine : null}
          number={(bgEdit ?? 0) + 1}
          onChange={editBg}
          onClear={clearBg}
          onClose={() => setBgEdit(null)}
        />
      )}
    </div>
  );
}
