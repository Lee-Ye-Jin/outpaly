import { useEffect, useRef, type CSSProperties } from 'react';
import { albumArtAssetId, effectiveBackground, type ProjectDoc } from '@outpaly/shared';
import { drawFrame, type FrameLayout } from '@outpaly/render-core';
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
}

/** 서버 렌더러와 같은 drawFrame() 으로 그린다. 그래서 여기서 보이는 그대로 MP4 가 나온다. */
export function ProjectCanvas({ doc, current = -1, pixelWidth, className, style, label, onLayout }: Props) {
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
  const assetId = effectiveBackground(doc, current).assetId;
  const bg = useImage(assetId ? assetsApi.fileUrl(assetId) : null);
  // 가사 영상의 앨범아트 (따로 고르지 않았으면 배경과 같은 이미지 → 같은 캐시를 쓴다)
  const artId = lyricsMode && doc.albumArtLayer.visible ? albumArtAssetId(doc) : null;
  const art = useImage(artId && artId !== assetId ? assetsApi.fileUrl(artId) : null);
  const width = pixelWidth ?? doc.output.width;
  const height = Math.round((width * doc.output.height) / doc.output.width);

  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    // 배경 이미지가 아직 오는 중이면 기다린다 (단색 → 이미지로 깜빡이지 않게). 실패하면 단색으로 그린다
    if (!ctx || !fontsReady || bg.status === 'loading' || art.status === 'loading') return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    // drawFrame 은 doc.output 크기의 캔버스를 가정하므로, 작은 캔버스에는 비율만큼 미리 줄인다
    ctx.scale(width / doc.output.width, width / doc.output.width);
    const images = (id: string) =>
      id === assetId && bg.status === 'ready' ? bg.image : id === artId && art.status === 'ready' ? art.image : null;
    const layout = drawFrame<HTMLImageElement>(ctx, doc, current, images);
    ctx.restore();
    onLayoutRef.current?.(layout);
  }, [doc, current, fontsReady, fontsVersion, width, height, bg, art, assetId, artId]);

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
