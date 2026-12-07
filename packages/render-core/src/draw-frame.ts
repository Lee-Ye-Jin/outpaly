// 프레임 한 장 그리기. 브라우저 <canvas> 미리보기와 Worker(@napi-rs/canvas) 렌더가 같은 함수를 쓴다.
// spikes/ffmpeg-render/src/draw-frame.mjs 를 옮긴 것.
// 좌표는 기준 화면 기준: 가로 1920x1080 (1cqw = 19.2px), 세로 1080x1920 (1cqw = 10.8px). shared 의 baseFrame()

import { computeStarts, easeOutCubic, formatTime, totalDuration, type FrameTransition } from '@outpaly/editor-core';
import { albumArtAssetId, baseFrame, effectiveBackground, type ProjectDoc } from '@outpaly/shared';
import { browserFonts, type FontResolver, type FontWeight } from './fonts.ts';
import type { FontId } from '@outpaly/shared';

const BASE_W = 1920;
const BASE_H = 1080;
const CQW = BASE_W / 100;
export const HIGHLIGHT_COLOR = '#FFD2BC';

export interface FrameImage {
  width: number;
  height: number;
}

/** CanvasRenderingContext2D 와 @napi-rs/canvas 의 SKRSContext2D 가 모두 만족하는 최소 인터페이스 */
export interface FrameContext<I extends FrameImage = FrameImage> {
  fillStyle: unknown;
  font: string;
  globalAlpha: number;
  textBaseline: string;
  save(): void;
  restore(): void;
  scale(x: number, y: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  drawImage(image: I, dx: number, dy: number, dw: number, dh: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  arcTo(x1: number, y1: number, x2: number, y2: number, r: number): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  closePath(): void;
  clip(): void;
  fill(): void;
  /** 흐린 배경. 브라우저(Chrome·Firefox)와 @napi-rs/canvas 가 지원한다. 없는 브라우저에서는 흐리지 않게 보인다 */
  filter?: string;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  /** 있으면 그림자 크기를 실제 픽셀 비율에 맞춘다 (shadowBlur·offset 은 scale() 의 영향을 받지 않음) */
  getTransform?(): { a: number; b: number };
}

/**
 * 배경 이미지를 그릴 위치·크기 (1920x1080 좌표).
 * cover: 화면을 꽉 채우고 넘치는 쪽을 자른다. contain: 이미지 전체가 보인다.
 * zoom 으로 더 키우고, focus 로 화면보다 큰 쪽에서 어디를 보일지 정한다 (0.5 = 가운데).
 */
export function backgroundRect(
  img: FrameImage,
  bg: { fit: 'cover' | 'contain'; zoom: number; focusX: number; focusY: number },
  frame = { width: BASE_W, height: BASE_H }
) {
  const fitScale =
    bg.fit === 'contain'
      ? Math.min(frame.width / img.width, frame.height / img.height)
      : Math.max(frame.width / img.width, frame.height / img.height);
  const w = img.width * fitScale * bg.zoom;
  const h = img.height * fitScale * bg.zoom;
  return { x: (frame.width - w) * bg.focusX, y: (frame.height - h) * bg.focusY, w, h };
}

function ellipsize(ctx: Pick<FrameContext, 'measureText'>, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid) + '…').width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo) + '…';
}

function hexToRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** drawFrame 이 실제로 그린 위치 (1920x1080 좌표). 편집기가 미리보기 위에 끌기 손잡이를 얹을 때 쓴다 */
export interface FrameLayout {
  title: Rect | null;
  tracklist: Rect | null;
  /** 가사 영상: 앨범아트 */
  albumArt: Rect | null;
  /** 가사 영상: 가사 칸. 세로 가운데가 지금 줄의 가운데(lyricsLayer.box.y) */
  lyrics: Rect | null;
  /** 진행 막대 + 시간 글자 (끌기 손잡이) */
  progress: Rect | null;
  /** 막대만 (렌더러가 FFmpeg 로 차오르는 막대를 그릴 자리) */
  progressBar: Rect | null;
  /** 오디오 비주얼라이저 칸 (drawFrame 은 그리지 않는다: MP4 는 FFmpeg, 미리보기는 Web Audio) */
  visualizer: Rect | null;
  /** 지난 시간 글자 자리: 왼쪽 x, 글자 기준선 y, 크기. 렌더러가 FFmpeg drawtext 로 같은 자리에 그린다 */
  elapsed: { x: number; baseline: number; size: number } | null;
}

/** 그릴 이미지: 한 장(배경)을 주거나, assets.id 로 찾는 함수를 준다 */
export type FrameImages<I> = I | null | ((assetId: string) => I | null);

/** 가사 한 줄을 칸 너비에 맞춰 줄바꿈 (띄어쓰기 기준, 한 단어가 너무 길면 글자 단위). 최대 3줄, 넘치면 … */
export function wrapText(ctx: Pick<FrameContext, 'measureText'>, text: string, maxWidth: number, maxRows = 3): string[] {
  if (!text) return [];
  const rows: string[] = [];
  let row = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = row ? `${row} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      row = candidate;
      continue;
    }
    if (row) rows.push(row);
    // 한 단어가 칸보다 길면 글자 단위로 자른다
    let piece = '';
    for (const ch of word) {
      if (piece && ctx.measureText(piece + ch).width > maxWidth) {
        rows.push(piece);
        piece = '';
      }
      piece += ch;
    }
    row = piece;
  }
  if (row) rows.push(row);
  if (rows.length <= maxRows) return rows;
  const kept = rows.slice(0, maxRows);
  kept[maxRows - 1] = ellipsize(ctx, `${kept[maxRows - 1]} ${rows.slice(maxRows).join(' ')}`, maxWidth);
  return kept;
}

/** 모서리가 둥근 사각형 경로 (roundRect 가 없는 환경도 있어 arcTo 로 그린다) */
function roundedPath(ctx: FrameContext<never>, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 트랙리스트 줄 높이 */
export const tracklistLineHeight = (ll: ProjectDoc['tracklistLayer'], cqw = CQW) => (ll.size * 1.3 + 0.7 * cqw) * ll.lineSpacing;

/** 트랙리스트를 놓을 칸. 직접 배치(box)가 있으면 그것을, 없으면 기본 배치(position)를 쓴다 */
export function tracklistBox(ll: ProjectDoc['tracklistLayer'], trackCount: number, base = { width: BASE_W, height: BASE_H }) {
  const { width: W, height: H } = base;
  const cqw = W / 100;
  const cols = ll.columns ?? (ll.position === 'bottom' ? 2 : 1);
  const rows = Math.ceil(trackCount / cols);
  const lineH = tracklistLineHeight(ll, cqw);
  if (ll.box) return { x: ll.box.x * W, y: ll.box.y * H, width: ll.box.width * W, cols, rows, lineH };
  // 세로 화면은 옆에 둘 자리가 좁아서 왼쪽·오른쪽도 제목 아래 넓은 칸에 둔다
  const portrait = H > W;
  const presets = {
    right: portrait ? { x: 8 * cqw, y: H * 0.3, width: 84 * cqw } : { x: W - 35 * cqw, y: 14 * cqw, width: 30 * cqw },
    left: portrait ? { x: 8 * cqw, y: H * 0.3, width: 84 * cqw } : { x: 5 * cqw, y: 18 * cqw, width: 30 * cqw },
    bottom: { x: 5 * cqw, y: H - 5 * cqw - rows * lineH, width: W - 10 * cqw }
  };
  return { ...presets[ll.position], cols, rows, lineH };
}

/** 정렬에 따라 글자를 시작할 x */
const alignedX = (align: 'left' | 'center' | 'right', anchorOrLeft: number, boxW: number, textW: number) =>
  align === 'center' ? anchorOrLeft + (boxW - textW) / 2 : align === 'right' ? anchorOrLeft + boxW - textW : anchorOrLeft;

/**
 * @param ctx      캔버스 컨텍스트. 캔버스 크기는 doc.output 과 같아야 한다.
 * @param doc      그릴 프로젝트
 * @param current  지금 나오는 곡 인덱스 (강조용, -1 이면 강조 없음)
 *                 가사 영상이면 지금 띄울 가사 줄 (-1 이면 첫 줄 전)
 * @param images   이미지 (한 장이면 배경으로, 함수면 assets.id 로 찾는다)
 * @param fonts    글꼴 이름 규칙. 브라우저는 기본값, Worker 는 serverFonts
 * @param transition 가사 영상: 줄이 바뀌는 중이면 전 줄(from)과 진행률 (editor-core frameStateAt / renderPlan)
 * @returns        제목·트랙리스트 등이 그려진 위치
 */
export function drawFrame<I extends FrameImage>(
  ctx: FrameContext<I>,
  doc: ProjectDoc,
  current: number,
  images: FrameImages<I>,
  fonts: FontResolver = browserFonts,
  transition: FrameTransition | null = null,
  /** 진행 막대의 지금 시각 (초). 미리보기만 준다. null 이면 막대 바탕과 전체 시간만 (차오르는 막대·지난 시간은 렌더러가 FFmpeg 로) */
  progressTime: number | null = null,
  /**
   * 무엇을 그릴지. static = 바뀌지 않는 층(배경·흐림·앨범아트·제목·진행 막대 바탕), dynamic = 바뀌는 층(가사·트랙리스트).
   * 렌더러가 가사 영상에서 static 을 한 번만 그려 두고 프레임마다 dynamic 만 덧그린다 (흐린 배경을 매번 다시 그리지 않게)
   */
  part: 'all' | 'static' | 'dynamic' = 'all'
): FrameLayout {
  const drawStatic = part !== 'dynamic';
  const drawDynamic = part !== 'static';
  const font = (id: FontId, weight: FontWeight, size: number) => {
    const f = fonts(id, weight);
    return `${f.weight} ${size}px "${f.family}"`;
  };
  // 기준 화면: 가로 1920x1080, 세로 1080x1920. 실제 출력(720p 등)은 k 배로 줄여 그린다
  const { width: W, height: H } = baseFrame(doc.output);
  const cqw = W / 100;
  const k = doc.output.width / W;
  const { titleLayer: tl, tracklistLayer: ll } = doc;
  // 곡마다 배경이 다를 수 있다 (없으면 프로젝트 배경). bgImage 는 그 배경의 이미지
  const bg = effectiveBackground(doc, current);
  const lyricsMode = doc.kind === 'lyrics';
  const lookup = (id: string | null): I | null => {
    if (!id) return null;
    if (typeof images === 'function') return images(id);
    return id === bg.assetId ? images : null; // 한 장만 받았으면 배경 이미지
  };
  // 배경 영상: 이미지 대신. 썸네일은 첫 화면 그림을 받아 그리고, 미리보기·렌더러는 받지 않는다 →
  // 배경 자리를 투명하게 두면 그 아래에 실제 영상(미리보기 <video>, 렌더러 FFmpeg)이 깔린다
  const videoBg = !!bg.videoAssetId;
  const bgImage = videoBg ? lookup(bg.videoAssetId) : lookup(bg.assetId);
  const layout: FrameLayout = {
    title: null,
    tracklist: null,
    albumArt: null,
    lyrics: null,
    progress: null,
    progressBar: null,
    elapsed: null,
    visualizer: null
  };

  ctx.save();
  ctx.scale(k, k);

  // 그림자 크기는 변환(scale)을 따르지 않으므로 실제 픽셀 비율을 곱한다 (썸네일에서 그림자가 번지지 않게)
  const t = ctx.getTransform?.();
  const px = t ? Math.hypot(t.a, t.b) : k;
  const shadow = (on: boolean, size: number) => {
    if (on) {
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = size * 0.18 * px;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = size * 0.04 * px;
    } else {
      ctx.shadowColor = 'rgba(0,0,0,0)';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
    }
  };

  // 배경
  if (drawStatic) {
    if (!videoBg || bgImage) {
      ctx.fillStyle = bg.color;
      ctx.fillRect(0, 0, W, H);
    }
    if (bgImage) {
      const r = backgroundRect(bgImage, bg, { width: W, height: H });
      if (bg.blur > 0 && 'filter' in ctx) {
        // 흐림 반경은 변환(scale)을 따르지 않으므로 실제 픽셀 비율을 곱한다 (썸네일도 같은 정도로 흐리게)
        ctx.save();
        ctx.filter = `blur(${bg.blur * px}px)`;
        // 화면 채우기면 가장자리가 어둡게 번지지 않도록 흐림 반경만큼 크게 그린다
        const m = bg.fit === 'cover' ? bg.blur * 2 : 0;
        ctx.drawImage(bgImage, r.x - m, r.y - m, r.w + 2 * m, r.h + 2 * m);
        ctx.restore();
      } else {
        ctx.drawImage(bgImage, r.x, r.y, r.w, r.h);
      }
    }
    if (bg.dim > 0) {
      ctx.fillStyle = `rgba(0,0,0,${bg.dim})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  ctx.textBaseline = 'top';

  // 앨범아트 (가사 영상): 정사각형으로 가운데를 잘라 그린다
  const art = doc.albumArtLayer;
  const artImage = drawStatic && lyricsMode && art.visible ? lookup(albumArtAssetId(doc)) : null;
  if (artImage) {
    // 한 변 = 화면의 짧은 쪽 × size (가로 화면이면 높이, 세로 화면이면 너비 기준)
    const size = art.size * Math.min(W, H);
    const x = art.position.x * W - size / 2;
    const y = art.position.y * H - size / 2;
    const path = () => {
      if (art.shape === 'circle') {
        ctx.beginPath();
        ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
        ctx.closePath();
      } else {
        roundedPath(ctx as unknown as FrameContext<never>, x, y, size, size, art.shape === 'rounded' ? size * 0.04 : 0);
      }
    };
    if (art.shadow) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = size * 0.06 * px;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = size * 0.02 * px;
      ctx.fillStyle = '#000';
      path();
      ctx.fill();
      ctx.restore();
    }
    ctx.save();
    path();
    ctx.clip();
    const r = backgroundRect(artImage, { fit: 'cover', zoom: 1, focusX: 0.5, focusY: 0.5 }, { width: size, height: size });
    ctx.drawImage(artImage, x + r.x, y + r.y, r.w, r.h);
    ctx.restore();
    layout.albumArt = { x, y, w: size, h: size };
  }

  // 제목: position 은 정렬 기준점 (left = 왼쪽 끝, center = 가운데, right = 오른쪽 끝)
  if (drawStatic && tl.visible && (tl.text || tl.subtitle)) {
    const ax = tl.position.x * W;
    const y = tl.position.y * H;
    // 기준점에서 화면 끝까지 남은 너비만 쓴다 (긴 제목이 화면 밖으로 나가지 않게 말줄임)
    const margin = 2 * cqw;
    const room = tl.align === 'left' ? W - ax : tl.align === 'right' ? ax : 2 * Math.min(ax, W - ax);
    const maxW = Math.max(W * 0.2, Math.min(W * 0.9, room - margin));
    shadow(tl.shadow, tl.size);

    ctx.font = font(tl.font, 700, tl.size);
    const title = ellipsize(ctx, tl.text, maxW);
    const titleW = ctx.measureText(title).width;
    ctx.font = font(tl.font, 400, tl.subtitleSize);
    const sub = tl.subtitle ? ellipsize(ctx, tl.subtitle, maxW) : '';
    const subW = sub ? ctx.measureText(sub).width : 0;
    const subY = y + tl.size * 1.05 + 0.8 * cqw;

    const blockW = Math.max(titleW, subW);
    const left = tl.align === 'center' ? ax - blockW / 2 : tl.align === 'right' ? ax - blockW : ax;

    ctx.fillStyle = tl.color;
    ctx.font = font(tl.font, 700, tl.size);
    ctx.fillText(title, alignedX(tl.align, left, blockW, titleW), y);
    if (sub) {
      ctx.fillStyle = hexToRgba(tl.color, 0.8);
      ctx.font = font(tl.font, 400, tl.subtitleSize);
      ctx.fillText(sub, alignedX(tl.align, left, blockW, subW), subY);
    }
    layout.title = { x: left, y, w: blockW, h: (sub ? subY + tl.subtitleSize * 1.25 : y + tl.size * 1.15) - y };
  }

  // 가사 (가사 영상): 지금 줄을 칸의 세로 가운데에, 앞뒤 줄은 작고 흐리게.
  // 전환 중이면 전(from)·후(current) 배치를 계산해 사이를 그린다 (slide: 위치·크기 보간, fade: 서로 겹쳐 흐리게)
  const ly = doc.lyricsLayer;
  if (drawDynamic && lyricsMode && ly.visible && ly.lines.length > 0) {
    const boxX = ly.box.x * W;
    const boxW = Math.max(W * 0.05, Math.min(ly.box.width * W, W - boxX));
    const cy = ly.box.y * H;
    const rowH = (size: number) => size * 1.3 * ly.lineSpacing;
    const gap = ly.size * 0.45 * ly.lineSpacing;
    // 한 줄 묶음 = 원문 + 발음(있으면) + 번역(있으면). 발음·번역은 원문의 subScale 배 크기
    type Item = { i: number; on: boolean; size: number; rows: string[]; pr: string[]; tr: string[]; top: number; alpha: number };
    const sub = ly.subScale ?? 0.6;
    const subH = (size: number, pr: string[], tr: string[]) => (pr.length + tr.length) * rowH(size * sub);
    const block = (i: number, on: boolean) => {
      const size = on ? ly.size : ly.size * 0.8;
      ctx.font = font(ly.font, on ? 700 : 400, size);
      const rows = wrapText(ctx, ly.lines[i]?.text ?? '', boxW);
      ctx.font = font(ly.font, 400, size * sub);
      const pronunciation = ly.showPronunciation !== false ? (ly.lines[i]?.pronunciation ?? '') : '';
      const translation = ly.showTranslation ? (ly.lines[i]?.translation ?? '') : '';
      const pr = pronunciation ? wrapText(ctx, pronunciation, boxW, 2) : [];
      const tr = translation ? wrapText(ctx, translation, boxW, 2) : [];
      return { i, on, size, rows, pr, tr, h: rows.length * rowH(size) + subH(size, pr, tr) };
    };
    /** c 번째 줄이 지금 줄일 때의 배치 */
    const arrange = (c: number) => {
      const items: Item[] = [];
      const center = c >= 0 && c < ly.lines.length ? block(c, true) : null;
      const centerH = center?.h ?? 0;
      let top = cy - centerH / 2;
      let bottom = cy + centerH / 2;
      if (center) items.push({ ...center, top, alpha: 1 });
      // 뒤 줄은 아래로, 앞 줄은 위로 쌓는다. 빈 줄(간주)은 건너뛴다
      for (let d = 1; d <= ly.contextLines && c + d < ly.lines.length; d++) {
        const b = block(c + d, false);
        if (b.h === 0) continue;
        bottom += centerH > 0 || bottom > cy ? gap : 0;
        items.push({ ...b, top: bottom, alpha: d === 1 ? 0.5 : 0.3 });
        bottom += b.h;
      }
      for (let d = 1; d <= ly.contextLines && c - d >= 0; d++) {
        const b = block(c - d, false);
        if (b.h === 0) continue;
        top -= gap + b.h;
        items.push({ ...b, top, alpha: d === 1 ? 0.5 : 0.3 });
      }
      return { items, top, bottom };
    };
    // 판 여백 (묶음 위아래·좌우)
    const pad = ly.size * 0.35;
    const draw = (b: Item) => {
      if (b.alpha <= 0.001) return;
      const ts = b.size * sub;
      const h = b.rows.length * rowH(b.size) + subH(b.size, b.pr, b.tr);
      // 반투명 판: 지금 묶음은 밝게, 다른 묶음은 어둡게 (panel = all 일 때만)
      if (ly.panel === 'all' || (ly.panel === 'current' && b.on)) {
        ctx.save();
        shadow(false, 0);
        ctx.fillStyle = b.on ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.35)';
        ctx.globalAlpha = Math.min(1, b.on ? 1 : b.alpha * 1.6);
        roundedPath(ctx as unknown as FrameContext<never>, boxX - pad, b.top - pad / 2, boxW + pad * 2, h + pad, pad * 0.4);
        ctx.fill();
        ctx.restore();
        shadow(ly.shadow, ly.size);
      }
      ctx.globalAlpha = Math.min(1, b.alpha);
      const line = (rows: string[], size: number, top: number) =>
        rows.forEach((row, k) => {
          const w = ctx.measureText(row).width;
          // 줄 높이 안에서 글자를 세로 가운데에
          ctx.fillText(row, alignedX(ly.align, boxX, boxW, w), top + k * rowH(size) + (rowH(size) - size * 1.15) / 2);
        });
      ctx.font = font(ly.font, b.on ? 700 : 400, b.size);
      ctx.fillStyle = b.on ? ly.highlightColor : ly.color;
      line(b.rows, b.size, b.top);
      let top = b.top + b.rows.length * rowH(b.size);
      ctx.font = font(ly.font, 400, ts);
      if (b.pr.length > 0) {
        // 발음: 따로 고른 색 (앞뒤 줄은 묶음 투명도대로 흐리게)
        ctx.fillStyle = ly.pronunciationColor ?? ly.highlightColor;
        line(b.pr, ts, top);
        top += b.pr.length * rowH(ts);
      }
      if (b.tr.length > 0) {
        ctx.fillStyle = b.on ? ly.highlightColor : ly.color;
        ctx.globalAlpha = Math.min(1, b.alpha) * 0.85;
        line(b.tr, ts, top);
      }
      ctx.globalAlpha = 1;
    };
    shadow(ly.shadow, ly.size);

    const to = arrange(current);
    if (!transition || ly.transition === 'none' || transition.from === current) {
      to.items.forEach(draw);
    } else {
      const p = easeOutCubic(transition.progress);
      const from = arrange(transition.from);
      if (ly.transition === 'fade') {
        from.items.forEach((it) => draw({ ...it, alpha: it.alpha * (1 - p) }));
        to.items.forEach((it) => draw({ ...it, alpha: it.alpha * p }));
      } else {
        const lerp = (a: number, b: number) => a + (b - a) * p;
        const a = new Map(from.items.map((it) => [it.i, it]));
        const b = new Map(to.items.map((it) => [it.i, it]));
        // 양쪽에 다 있는 줄이 움직인 거리 = 새로 들어오거나 나가는 줄도 같이 움직일 거리
        const ref = [transition.from, current].find((i) => a.has(i) && b.has(i));
        const shift = ref === undefined ? 0 : b.get(ref)!.top - a.get(ref)!.top;
        for (const i of new Set([...a.keys(), ...b.keys()])) {
          const x = a.get(i);
          const y = b.get(i);
          if (x && y) {
            draw({
              i,
              on: p < 0.5 ? x.on : y.on,
              // 지금 줄이었거나 될 줄은 큰 글자 기준으로 줄바꿈한 것을 쓴다 (커지는 동안 칸을 넘지 않게)
              rows: x.on ? x.rows : y.rows,
              pr: x.on ? x.pr : y.pr,
              tr: x.on ? x.tr : y.tr,
              size: lerp(x.size, y.size),
              top: lerp(x.top, y.top),
              alpha: lerp(x.alpha, y.alpha)
            });
          } else if (x) draw({ ...x, top: x.top + shift * p, alpha: x.alpha * (1 - p) });
          else if (y) draw({ ...y, top: y.top - shift * (1 - p), alpha: y.alpha * p });
        }
      }
    }
    // 끌기 손잡이: 지금 줄 가운데를 기준으로 위아래 대칭 (최소 한 줄 높이)
    const half = Math.max(cy - to.top, to.bottom - cy, rowH(ly.size) / 2);
    layout.lyrics = { x: boxX, y: cy - half, w: boxW, h: half * 2 };
  }

  // 트랙리스트 (플레이리스트만)
  if (drawDynamic && !lyricsMode && ll.visible && doc.tracks.length > 0) {
    const starts = computeStarts(doc.tracks);
    const box = tracklistBox(ll, doc.tracks.length, { width: W, height: H });
    const colGap = 3 * cqw;
    const colW = (box.width - (box.cols - 1) * colGap) / box.cols;
    // 타임스탬프 칸 너비는 항상 보통 굵기로 잰다 (강조된 곡의 제목만 밀리지 않게)
    ctx.font = font(ll.font, 400, ll.size);
    const tsWidth = ll.showTimestamps ? ctx.measureText('0:00:00').width * 0.75 + 1.4 * cqw : 0;
    shadow(ll.shadow, ll.size);

    doc.tracks.forEach((t, i) => {
      const colX = box.x + Math.floor(i / box.rows) * (colW + colGap);
      const y = box.y + (i % box.rows) * box.lineH;
      const on = ll.highlightCurrent && i === current;
      ctx.font = font(ll.font, on ? 700 : 400, ll.size);
      const name = ellipsize(ctx, t.displayTitle, colW - tsWidth);
      const lineW = tsWidth + ctx.measureText(name).width;
      const x = alignedX(ll.align, colX, colW, lineW);
      ctx.fillStyle = on ? HIGHLIGHT_COLOR : hexToRgba(ll.color, 0.86);
      if (ll.showTimestamps) {
        ctx.globalAlpha = 0.85;
        ctx.fillText(formatTime(starts[i] ?? 0), x, y);
        ctx.globalAlpha = 1;
      }
      ctx.fillText(name, x + tsWidth, y);
    });
    layout.tracklist = { x: box.x, y: box.y, w: box.width, h: box.rows * box.lineH };
  }

  const vz = doc.visualizerLayer;
  if (vz?.visible)
    layout.visualizer = {
      x: vz.box.x * W,
      y: vz.box.y * H,
      w: Math.min(vz.box.width * W, W - vz.box.x * W),
      h: Math.min(vz.box.height * H, H - vz.box.y * H)
    };

  // 진행 막대와 시간
  const pl = doc.progressLayer;
  const total = totalDuration(doc.tracks);
  if (drawStatic && pl?.visible && total > 0) {
    const bx = pl.box.x * W;
    const bw = Math.max(W * 0.05, Math.min(pl.box.width * W, W - bx));
    const th = pl.thickness;
    const by = pl.box.y * H - th / 2;
    shadow(false, 0);
    ctx.fillStyle = hexToRgba(pl.color, 0.3);
    ctx.fillRect(bx, by, bw, th);
    if (progressTime !== null) {
      ctx.fillStyle = pl.color;
      ctx.fillRect(bx, by, bw * Math.max(0, Math.min(1, progressTime / total)), th);
    }
    layout.progress = { x: bx, y: by, w: bw, h: th };
    layout.progressBar = { x: bx, y: by, w: bw, h: th };
    if (pl.showTime) {
      const baseline = by - pl.timeSize * 0.45;
      shadow(pl.shadow, pl.timeSize);
      ctx.font = font(pl.font, 400, pl.timeSize);
      ctx.fillStyle = pl.timeColor;
      ctx.textBaseline = 'alphabetic';
      const totalText = formatTime(total);
      ctx.fillText(totalText, bx + bw - ctx.measureText(totalText).width, baseline);
      if (progressTime !== null) ctx.fillText(formatTime(Math.min(progressTime, total)), bx, baseline);
      ctx.textBaseline = 'top';
      layout.elapsed = { x: bx, baseline, size: pl.timeSize };
      layout.progress = { x: bx, y: baseline - pl.timeSize, w: bw, h: by + th - (baseline - pl.timeSize) };
    }
  }

  ctx.restore();
  return layout;
}

/** 곡 사이 크로스페이드에서 전 곡 화면의 불투명도 (진행률 0 → 1, 부드럽게 시작해 부드럽게 끝나는 smoothstep) */
export function crossfadeFromOpacity(progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  return 1 - p * p * (3 - 2 * p);
}

/** 곡 사이 크로스페이드에 쓰는 보조 캔버스 (본 캔버스와 같은 크기·같은 변환으로 준비해서 넘긴다) */
export interface ScratchCanvas<I extends FrameImage> {
  ctx: FrameContext<I>;
  /** ctx 의 캔버스를 이미지처럼 그릴 수 있는 값 (HTMLCanvasElement, @napi-rs Canvas) */
  image: I;
}

/**
 * 화면 상태(editor-core frameStateAt / renderPlan)대로 그린다.
 * - 가사 영상: 가사 줄 전환은 drawFrame 이 직접 보간
 * - 플레이리스트: 곡 사이 전환이면 전 곡 화면(scratch 에 그림)을 새 곡 화면 위에 점점 투명하게 겹친다
 */
export function drawFrameState<I extends FrameImage>(
  ctx: FrameContext<I>,
  doc: ProjectDoc,
  state: { current: number; transition: FrameTransition | null },
  images: FrameImages<I>,
  fonts: FontResolver = browserFonts,
  scratch?: ScratchCanvas<I>,
  /** 미리보기의 진행 막대 시각 (drawFrame 참고) */
  progressTime: number | null = null
): FrameLayout {
  const t = state.transition;
  if (doc.kind === 'lyrics') return drawFrame(ctx, doc, state.current, images, fonts, t, progressTime);
  const layout = drawFrame(ctx, doc, state.current, images, fonts, null, progressTime);
  if (t && scratch && t.from !== state.current) {
    drawFrame(scratch.ctx, doc, t.from, images, fonts, null, progressTime);
    ctx.save();
    ctx.globalAlpha = crossfadeFromOpacity(t.progress);
    ctx.drawImage(scratch.image, 0, 0, doc.output.width, doc.output.height);
    ctx.restore();
  }
  return layout;
}
