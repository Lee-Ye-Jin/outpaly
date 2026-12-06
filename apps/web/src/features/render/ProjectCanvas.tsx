import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { albumArtAssetId, effectiveBackground, type ProjectDoc } from '@outpaly/shared';
import { drawFrameState, type FrameContext, type FrameLayout } from '@outpaly/render-core';
import { frameStateAt, transitionSeconds, type FrameState } from '@outpaly/editor-core';
import { assetsApi } from '../../services/assets-api.ts';
import { useFonts } from './useFontsReady.ts';
import { useImage } from './useImage.ts';

interface Props {
  doc: ProjectDoc;
  /** 강조할 곡 (-1: 없음) */
  current?: number;
  /** 캔버스 실제 픽셀 너비. 미리보기는 출력 해상도 그대로, 썸네일은 작게 */
  pixelWidth?: number;
  className?: string;
  style?: CSSProperties;
  label: string;
  /** 그린 뒤 제목·트랙리스트 위치를 알려 준다 (편집기의 끌기 손잡이) */
  onLayout?: (layout: FrameLayout) => void;
  /**
   * 가사 영상 재생 시계. 주면 current 대신 시각으로 화면 상태를 정하고,
   * 재생 중에는 화면 갱신마다(requestAnimationFrame) 그려 가사 전환이 MP4 와 같이 부드럽게 움직인다
   */
  clock?: { playing: boolean; time: number; now: () => number };
  /** 진행 막대에 보여 줄 시각 (편집기 미리보기). 없으면 막대 바탕만 */
  progressTime?: number;
  /** 편집기 미리보기: 배경 영상은 캔버스 아래 실제 <video> 가 보여 주므로 그 자리를 비워 둔다. 아니면(썸네일) 첫 화면 그림을 그린다 */
  liveVideo?: boolean;
}

const sameState = (a: FrameState | null, b: FrameState) =>
  !!a && a.current === b.current && a.transition?.from === b.transition?.from && a.transition?.progress === b.transition?.progress;

/** 서버 렌더러와 같은 drawFrame() 으로 그린다. 그래서 여기서 보이는 그대로 MP4 가 나온다. */
export function ProjectCanvas({ doc, current: currentProp = -1, pixelWidth, className, style, label, onLayout, clock, progressTime, liveVideo = false }: Props) {
  // ---- 가사 전환 애니메이션 ----
  const [anim, setAnim] = useState<FrameState | null>(null);
  const clockRef = useRef(clock);
  clockRef.current = clock;
  // 가사 영상은 늘 시각 기준, 플레이리스트는 곡 사이 화면 페이드가 있을 때만
  const animated = !!clock && (doc.kind === 'lyrics' || transitionSeconds(doc) > 0);
  const scratchRef = useRef<HTMLCanvasElement | null>(null);
  const playing = !!clock?.playing;
  const pausedTime = playing ? null : (clock?.time ?? null);
  useEffect(() => {
    if (!animated) return setAnim(null);
    if (!playing) return setAnim(frameStateAt(doc, pausedTime ?? 0));
    let raf = 0;
    const tick = () => {
      const c = clockRef.current;
      if (c) {
        const st = frameStateAt(doc, c.now());
        setAnim((prev) => (sameState(prev, st) ? prev : st));
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [animated, playing, pausedTime, doc]);
  const current = anim?.current ?? currentProp;
  const transition = anim?.transition ?? null;

  const ref = useRef<HTMLCanvasElement>(null);
  const onLayoutRef = useRef(onLayout);
  onLayoutRef.current = onLayout;
  // 실제로 그릴 글자가 든 글자 묶음을 받는다 (제목·부제는 제목 글꼴, 곡 제목·시각은 트랙리스트 글꼴)
  const titleFonts = useFonts([doc.titleLayer.font], `${doc.titleLayer.text}${doc.titleLayer.subtitle}…`);
  const listFonts = useFonts([doc.tracklistLayer.font], `${doc.tracks.map((t) => t.displayTitle).join('')}0123456789:…`);
  const lyricsMode = doc.kind === 'lyrics';
  // 가사 글꼴은 화면에 띄울 수 있는 모든 줄의 글자 (재생하면서 줄이 바뀔 때마다 기다리지 않게)
  const lyricFonts = useFonts(lyricsMode ? [doc.lyricsLayer.font] : [], lyricsMode ? doc.lyricsLayer.lines.map((l) => l.text).join('') + '…' : '');
  const fontsReady = titleFonts.ready && listFonts.ready && lyricFonts.ready;
  const fontsVersion = titleFonts.version + listFonts.version + lyricFonts.version;
  // 지금 곡의 배경 (곡별 배경이 없으면 프로젝트 배경)
  const bgNow = effectiveBackground(doc, current);
  const assetId = bgNow.videoAssetId ? null : bgNow.assetId;
  const bg = useImage(assetId ? assetsApi.fileUrl(assetId) : null);
  const videoId = bgNow.videoAssetId;
  const poster = useImage(videoId && !liveVideo ? assetsApi.posterUrl(videoId) : null);
  // 가사 영상의 앨범아트 (따로 고르지 않았으면 배경과 같은 이미지 → 같은 캐시를 쓴다)
  const artId = lyricsMode && doc.albumArtLayer.visible ? albumArtAssetId(doc) : null;
  const art = useImage(artId && artId !== assetId ? assetsApi.fileUrl(artId) : null);
  const width = pixelWidth ?? doc.output.width;
  const height = Math.round((width * doc.output.height) / doc.output.width);

  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    // 배경 이미지가 아직 오는 중이면 기다린다 (단색 → 이미지로 깜빡이지 않게). 실패하면 단색으로 그린다
    if (!ctx || !fontsReady || bg.status === 'loading' || art.status === 'loading' || poster.status === 'loading') return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    // drawFrame 은 doc.output 크기의 캔버스를 가정하므로, 작은 캔버스에는 비율만큼 미리 줄인다
    ctx.scale(width / doc.output.width, width / doc.output.width);
    const images = (id: string) =>
      id === assetId && bg.status === 'ready'
        ? bg.image
        : id === videoId && poster.status === 'ready'
          ? poster.image
          : id === artId && art.status === 'ready'
            ? art.image
            : null;
    // 곡 사이 크로스페이드: 전 곡 화면을 그릴 보조 캔버스 (본 캔버스와 같은 크기·같은 축소)
    let scratch: { ctx: FrameContext<HTMLImageElement>; image: HTMLImageElement } | undefined;
    if (transition && doc.kind !== 'lyrics') {
      const sc = (scratchRef.current ??= document.createElement('canvas'));
      if (sc.width !== width || sc.height !== height) {
        sc.width = width;
        sc.height = height;
      }
      const sctx = sc.getContext('2d');
      if (sctx) {
        sctx.setTransform(width / doc.output.width, 0, 0, width / doc.output.width, 0, 0);
        scratch = { ctx: sctx as unknown as FrameContext<HTMLImageElement>, image: sc as unknown as HTMLImageElement };
      }
    }
    const layout = drawFrameState<HTMLImageElement>(ctx, doc, { current, transition }, images, undefined, scratch, progressTime ?? null);
    ctx.restore();
    // 전환 중에는 끌기 손잡이 위치를 알리지 않는다 (편집기 전체를 매 프레임 다시 그리지 않게)
    if (!transition) onLayoutRef.current?.(layout);
  }, [doc, current, transition, progressTime, fontsReady, fontsVersion, width, height, bg, art, assetId, artId, poster, videoId]);

  return (
    <canvas
      ref={ref}
      width={width}
      height={height}
      role="img"
      aria-label={bg.status === 'error' ? `${label} (배경 이미지를 불러오지 못했어요)` : label}
      className={className}
      style={{ aspectRatio: `${doc.output.width} / ${doc.output.height}`, ...style }}
    />
  );
}
