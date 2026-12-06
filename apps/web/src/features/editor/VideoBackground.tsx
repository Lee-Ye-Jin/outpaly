// 편집기 미리보기의 배경 영상. 캔버스(drawFrame)는 배경 영상 자리를 투명하게 두고, 그 아래에 실제 <video> 를 깐다.
// MP4 는 렌더러가 FFmpeg 로 같은 규칙(맞추기·위치·확대·흐리게)으로 깐다. 어둡게는 캔버스가 이미 칠한다.
// 재생 위치: 곡 구간 시작부터 흐른 시간을 영상 길이로 나눈 나머지 (영상은 반복)

import { useEffect, useRef, useState } from 'react';
import { baseFrame, effectiveBackground, lyricsBackgroundLine, type ProjectDoc } from '@outpaly/shared';
import { computeStarts } from '@outpaly/editor-core';
import { assetsApi } from '../../services/assets-api.ts';

/** 가사 영상 구간의 영상 기준 시작 시각: 배경을 바꾼 줄의 원곡 시각을 영상 시각으로 (곡 앞부분을 잘랐으면 그만큼 당긴다) */
function lyricsSectionStart(doc: ProjectDoc, line: number): number {
  if (line < 0) return 0;
  const t = doc.lyricsLayer.lines[line]?.time ?? 0;
  return Math.max(0, t - (doc.tracks[0]?.trimStart ?? 0));
}

interface Props {
  doc: ProjectDoc;
  current: number;
  /** 영상 기준 재생 시각 */
  time: number;
  playing: boolean;
}

export function VideoBackground({ doc, current, time, playing }: Props) {
  const bg = effectiveBackground(doc, current);
  const ref = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(0);
  // 지금 구간의 시작 시각 (플레이리스트: 곡 시작, 가사 영상: 배경을 바꾼 줄의 영상 시각, 없으면 0). 렌더러도 구간마다 영상을 처음부터 튼다
  const bgLine = doc.kind === 'lyrics' ? lyricsBackgroundLine(doc, current) : -1;
  const segStart = doc.kind === 'lyrics' ? lyricsSectionStart(doc, bgLine) : (computeStarts(doc.tracks)[current] ?? 0);
  const local = Math.max(0, time - segStart);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [bg.videoAssetId]);

  // 재생 중이면 영상도 재생 (곡이 바뀌면 그 구간 처음부터), 멈추면 그 시각의 화면으로
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const target = () => (v.duration > 0 ? local % v.duration : 0);
    if (playing) {
      if (Math.abs(v.currentTime - target()) > 0.6) v.currentTime = target();
      void v.play().catch(() => undefined);
    } else {
      v.pause();
      if (Math.abs(v.currentTime - target()) > 0.05) v.currentTime = target();
    }
  }, [playing, bg.videoAssetId, bgLine, doc.kind === 'lyrics' ? null : current, playing ? Math.floor(local / 2) : local]);

  if (!bg.videoAssetId) return null;
  const k = boxW > 0 ? boxW / baseFrame(doc.output).width : 0;
  const origin = `${bg.focusX * 100}% ${bg.focusY * 100}%`;
  return (
    <div ref={boxRef} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-[10px]" style={{ background: bg.color }}>
      <video
        ref={ref}
        key={bg.videoAssetId}
        src={assetsApi.fileUrl(bg.videoAssetId)}
        muted
        loop
        playsInline
        preload="auto"
        className="h-full w-full"
        style={{
          objectFit: bg.fit,
          objectPosition: origin,
          transform: bg.zoom !== 1 ? `scale(${bg.zoom})` : undefined,
          transformOrigin: origin,
          filter: bg.blur > 0 && k > 0 ? `blur(${bg.blur * k}px)` : undefined
        }}
      />
    </div>
  );
}
