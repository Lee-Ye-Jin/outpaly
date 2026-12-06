// 렌더 파이프라인 (DB 를 모르는 순수 단계). spikes/ffmpeg-render 에서 검증한 방식:
//   1. 그림이 바뀌는 구간마다 drawFrame() 으로 PNG 한 장 (플레이리스트: 곡마다, 가사 영상: 가사 줄이 바뀔 때마다,
//      가사 전환(슬라이드·페이드) 중에는 1/fps 초마다 한 장)
//      화면은 Canvas 가 그린다, drawtext 안 씀
//   2. 오디오: 곡별 atrim·volume·무음 → 계산한 길이에 정확히 맞춰 concat → AAC
//   3. 영상: PNG 를 곡 길이만큼 보여 주는 concat 목록 → x264 stillimage (오디오와 동시에)
//   4. 합치기: -c copy (재인코딩 없음) + faststart
// 주의: -vf fps=… 는 긴 정지 화면에서 복제 프레임을 한꺼번에 만들어 메모리가 터진다 → -r + -fps_mode cfr

import fs from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage, type Canvas, type Image } from '@napi-rs/canvas';
import { playedDuration, renderPlan, slotDuration, timestampsText, totalDuration } from '@outpaly/editor-core';
import { actualWeight, crossfadeFromOpacity, drawFrame, serverFonts, type FrameContext, type FrameLayout } from '@outpaly/render-core';
import { baseFrame, effectiveBackground, lyricsBackgroundLine, type ProjectDoc, type RenderSnapshot } from '@outpaly/shared';
import type { FileStore } from '@outpaly/storage';
import { probeDuration, RenderCancelledError, runFfmpeg } from './ffmpeg.ts';
import { fontFile } from './fonts.ts';

/** 사용자에게 그대로 보여 줘도 되는 실패 이유 */
export class RenderInputError extends Error {}

export type RenderPhase = 'PREPARING' | 'PROCESSING';

export interface PipelineContext {
  store: FileStore;
  ffmpegPath: string;
  /** 이 작업 전용 빈 폴더 */
  workDir: string;
  signal?: AbortSignal;
  /** phase 안에서의 진행률 0~1 */
  onProgress?: (phase: RenderPhase, ratio: number) => void;
}

export interface PipelineResult {
  outputPath: string;
  /** 계산한 영상 길이 (초) */
  expectedDuration: number;
  /** 실제 MP4 길이 */
  actualDuration: number;
  width: number;
  height: number;
  timestamps: string;
}

function throwIfCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new RenderCancelledError();
}

/** concat 목록용 경로: 슬래시 + 작은따옴표 이스케이프 */
const listPath = (p: string) => path.resolve(p).replace(/\\/g, '/').replace(/'/g, "'\\''");
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export async function renderSnapshot(snapshot: RenderSnapshot, ctx: PipelineContext): Promise<PipelineResult> {
  const { doc, sources } = snapshot;
  const { width, height, fps } = doc.output;
  const report = (phase: RenderPhase, r: number) => ctx.onProgress?.(phase, Math.max(0, Math.min(1, r)));
  if (doc.tracks.length === 0) throw new RenderInputError('곡이 없어요. 곡을 추가한 뒤 다시 시도해 주세요.');

  const total = r3(totalDuration(doc.tracks));
  const slot = (i: number) => r3(slotDuration(doc.tracks[i]!));

  // ---------- 1. PREPARING: 원본 확인 + 프레임 ----------
  report('PREPARING', 0);
  const inputs: string[] = [];
  for (const t of doc.tracks) {
    const src = sources[t.id];
    if (!src || !(await ctx.store.stat(src.storageKey))) {
      throw new RenderInputError(`"${t.displayTitle}" 원본 파일을 찾을 수 없어요. 곡을 다시 올려 주세요.`);
    }
    inputs.push(await ctx.store.withLocalFile(src.storageKey, async (p) => p));
  }

  // 이미지 (프로젝트 배경 + 곡별 배경 + 앨범아트, 같은 이미지는 한 번만 읽는다).
  // 업로드 때 회전 반영·메타데이터 제거를 마친 파일이라 브라우저 미리보기와 같은 모습이다
  const sourcesById: Record<string, { storageKey: string }> = { ...(snapshot.backgrounds ?? {}) };
  if (snapshot.background && doc.background.assetId && !sourcesById[doc.background.assetId]) {
    sourcesById[doc.background.assetId] = snapshot.background; // 예전 형식 스냅샷
  }
  const images = new Map<string, Image>();
  for (const [assetId, { storageKey }] of Object.entries(sourcesById)) {
    if (!(await ctx.store.stat(storageKey))) {
      throw new RenderInputError('배경 이미지 파일을 찾을 수 없어요. 편집기에서 배경을 다시 골라 주세요.');
    }
    images.set(assetId, await ctx.store.withLocalFile(storageKey, (p) => loadImage(p)));
  }
  const imageOf = (id: string): Image | null => images.get(id) ?? null;
  // 배경 영상 원본 (렌더러가 FFmpeg 로 바탕에 깐다. drawFrame 에는 넘기지 않아 그 자리가 투명해진다)
  const videoPaths = new Map<string, string>();
  for (const [assetId, { storageKey }] of Object.entries(snapshot.videos ?? {})) {
    if (!(await ctx.store.stat(storageKey))) throw new RenderInputError('배경 영상 파일을 찾을 수 없어요. 편집기에서 영상을 다시 골라 주세요.');
    videoPaths.set(assetId, await ctx.store.withLocalFile(storageKey, async (p) => p));
  }
  const hasVideo = videoPaths.size > 0;
  const segments = renderPlan(doc, fps);
  let frameLayout: FrameLayout | null = null;
  const canvasCtx = (c: Canvas) => c.getContext('2d') as unknown as FrameContext<Image>;
  const asImage = (c: Canvas) => c as unknown as Image;

  // 속도: 프레임 저장(인코딩)이 가장 오래 걸려서 캔버스 여러 장을 돌려 쓰며 동시에 인코딩한다.
  // PNG 대신 고화질 JPEG: 장당 약 70ms → 20ms. 어차피 H.264 로 다시 압축하므로 화질 차이는 보이지 않는다
  const POOL = 4;
  const pool = Array.from({ length: POOL }, () => {
    const canvas = createCanvas(width, height);
    return { canvas, ctx: canvasCtx(canvas), raw: canvas.getContext('2d'), pending: null as Promise<void> | null };
  });

  // 가사 영상: 바뀌지 않는 층(흐린 배경·앨범아트·제목·진행 막대 바탕)은 구간 배경마다 한 번만 그려 두고, 프레임마다 가사만 덧그린다.
  // 구간별 배경: 배경을 바꾼 줄 번호(-1 = 프로젝트 배경)로 그려 둔 층을 고른다. 시간 순서라 최근 몇 장만 들고 있으면 된다
  const lyricsMode = doc.kind === 'lyrics';
  const bases = new Map<number, Canvas>();
  const baseOf = (current: number): Canvas => {
    const at = lyricsBackgroundLine(doc, current);
    let c = bases.get(at);
    if (!c) {
      c = createCanvas(width, height);
      const drawn = drawFrame(canvasCtx(c), doc, at, imageOf, serverFonts, null, null, 'static');
      frameLayout ??= drawn;
      bases.set(at, c);
      if (bases.size > 3) bases.delete(bases.keys().next().value!);
    }
    return c;
  };
  if (lyricsMode) baseOf(-1);
  // 플레이리스트: 곡 화면을 한 번 그려 두고, 곡 사이 크로스페이드는 그려 둔 두 화면을 섞기만 한다
  const screens = new Map<number, Canvas>();
  const screenOf = (current: number): Canvas => {
    let c = screens.get(current);
    if (!c) {
      c = createCanvas(width, height);
      const drawn = drawFrame(canvasCtx(c), doc, current, imageOf, serverFonts);
      frameLayout ??= drawn;
      screens.set(current, c);
      // 곡 순서대로 그리므로 최근 몇 장만 들고 있으면 된다 (긴 플레이리스트에서 메모리가 늘지 않게)
      if (screens.size > 3) screens.delete(screens.keys().next().value!);
    }
    return c;
  };

  const frames: string[] = [];
  for (const [i, seg] of segments.entries()) {
    throwIfCancelled(ctx.signal);
    const slot = pool[i % POOL]!;
    if (slot.pending) await slot.pending;
    const g = slot.ctx;
    // 배경 영상이면 그림에 투명한 곳이 있어 앞 프레임이 비치지 않게 지운다
    slot.raw.clearRect(0, 0, width, height);
    const { current, transition } = seg.state;
    if (lyricsMode) {
      g.drawImage(asImage(baseOf(current)), 0, 0, width, height);
      drawFrame(g, doc, current, imageOf, serverFonts, transition, null, 'dynamic');
    } else {
      g.drawImage(asImage(screenOf(current)), 0, 0, width, height);
      if (transition && transition.from !== current) {
        g.save();
        g.globalAlpha = crossfadeFromOpacity(transition.progress);
        g.drawImage(asImage(screenOf(transition.from)), 0, 0, width, height);
        g.restore();
      }
    }
    // 배경 영상이 있으면 투명도를 지키는 PNG (JPEG 는 투명도가 없다), 없으면 빠른 JPEG
    const file = path.join(ctx.workDir, `frame_${String(i).padStart(5, '0')}.${hasVideo ? 'png' : 'jpg'}`);
    slot.pending = (hasVideo ? slot.canvas.encode('png') : slot.canvas.encode('jpeg', 95)).then((buf) => fs.writeFile(file, buf));
    frames.push(file);
    report('PREPARING', (i + 1) / segments.length);
  }
  await Promise.all(pool.map((p) => p.pending));
  throwIfCancelled(ctx.signal);

  // 영상 입력 목록은 인코딩을 시작하기 전에 만든다.
  // (오디오 인코딩을 먼저 시작하고 여기서 await 하면, 그 사이 오디오가 실패했을 때 처리되지 않은 오류가 되어
  //  Worker 프로세스가 죽을 수 있다 — 테스트가 잡아낸 버그)
  const framesList = path.join(ctx.workDir, 'frames.txt');
  const lines = ['ffconcat version 1.0'];
  frames.forEach((f, i) => lines.push(`file '${listPath(f)}'`, `duration ${segments[i]!.duration.toFixed(3)}`));
  await fs.writeFile(framesList, lines.join('\n'));

  // ---------- 2~3. PROCESSING: 오디오·영상 동시 인코딩 ----------
  let audioP = 0;
  let videoP = 0;
  let muxP = 0;
  // 오디오·영상 각 45%, 합치기 10%
  const processing = () => report('PROCESSING', audioP * 0.45 + videoP * 0.45 + muxP * 0.1);

  // 오디오·영상 중 하나가 실패(또는 취소)하면 다른 하나도 바로 멈춘다
  const inner = new AbortController();
  const both = ctx.signal ? AbortSignal.any([ctx.signal, inner.signal]) : inner.signal;

  const audioPath = path.join(ctx.workDir, 'audio.m4a');
  const chains = doc.tracks.map((t, i) => {
    const f = [`atrim=start=${t.trimStart}${t.trimEnd !== null ? `:end=${t.trimEnd}` : ''}`, 'asetpts=PTS-STARTPTS'];
    if (t.gain) f.push(`volume=${t.gain}dB`);
    // 곡 사이 소리 페이드: 곡 끝은 줄이고 시작은 키운다 (곡을 겹치지 않아서 타임스탬프는 그대로)
    const fade = doc.kind === 'lyrics' ? 0 : Math.min(doc.songTransition?.audio ?? 0, playedDuration(t) / 2);
    if (fade > 0) f.push(`afade=t=in:st=0:d=${fade}`, `afade=t=out:st=${r3(playedDuration(t) - fade)}:d=${fade}`);
    f.push('aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo');
    // 곡 뒤 무음 + MP3 끝 패딩 오차 제거: 계산한 칸 길이에 정확히 맞춘다 (타임스탬프 = 실제 곡 경계)
    f.push(`apad=whole_dur=${slot(i)}`, `atrim=end=${slot(i)}`);
    return `[${i}:a]${f.join(',')}[a${i}]`;
  });
  const concat = `${doc.tracks.map((_, i) => `[a${i}]`).join('')}concat=n=${doc.tracks.length}:v=0:a=1[aout]`;
  const audio = runFfmpeg(
    [
      ...inputs.flatMap((p) => ['-i', p]),
      '-filter_complex',
      [...chains, concat].join(';'),
      '-map',
      '[aout]',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      audioPath
    ],
    {
      ffmpegPath: ctx.ffmpegPath,
      signal: both,
      totalSec: total,
      onProgress: (r) => {
        audioP = r;
        processing();
      }
    }
  );

  const videoPath = path.join(ctx.workDir, 'video.mp4');
  // 비주얼라이저는 완성된 오디오를 입력으로 쓰므로 오디오가 끝난 뒤 영상을 만든다 (없으면 둘을 동시에)
  const withViz = !!doc.visualizerLayer?.visible && !!(frameLayout as FrameLayout | null)?.visualizer;
  const videoBg = hasVideo ? videoBase(doc, videoPaths, { width, height, fps, total }, withViz ? 2 : 1, segments) : null;
  const startVideo = () =>
    runFfmpeg(
      [
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        framesList,
        ...(withViz ? ['-i', audioPath] : []),
        ...(videoBg?.inputs ?? []),
        // 마지막 화면 늘리기(tpad) + 진행 막대 + 비주얼라이저: videoFilter 참고
        ...videoFilter(doc, frameLayout, { width, height, fps, total }, withViz, videoBg),
        '-r',
        String(fps),
        '-fps_mode',
        'cfr',
        '-c:v',
        'libx264',
        '-tune',
        'stillimage',
        '-preset',
        'veryfast',
        '-crf',
        '20',
        '-g',
        String(fps * 10),
        '-t',
        total.toFixed(3),
        '-an',
        videoPath
      ],
      {
        ffmpegPath: ctx.ffmpegPath,
        signal: both,
        totalSec: total,
        onProgress: (r) => {
          videoP = r;
          processing();
        }
      }
    );
  const video = withViz ? audio.then(startVideo) : startVideo();

  const stopOther = (e: unknown) => {
    inner.abort();
    throw e;
  };
  try {
    await Promise.all([audio.catch(stopOther), video.catch(stopOther)]);
  } catch (e) {
    // 사용자가 취소했으면 그 사실을, 아니면 먼저 난 오류를 알린다 (멈춘 쪽의 "취소" 오류가 아니라)
    await Promise.allSettled([audio, video]);
    if (ctx.signal?.aborted) throw new RenderCancelledError();
    throw e;
  }

  const outputPath = path.join(ctx.workDir, 'output.mp4');
  await runFfmpeg(
    ['-i', videoPath, '-i', audioPath, '-map', '0:v', '-map', '1:a', '-c', 'copy', '-t', total.toFixed(3), '-movflags', '+faststart', outputPath],
    {
      ffmpegPath: ctx.ffmpegPath,
      signal: ctx.signal,
      totalSec: total,
      onProgress: (r) => {
        muxP = r;
        processing();
      }
    }
  );
  report('PROCESSING', 1);

  const actualDuration = await probeDuration(ctx.ffmpegPath, outputPath);
  return {
    outputPath,
    expectedDuration: total,
    actualDuration,
    width,
    height,
    timestamps: timestampsText(doc.tracks)
  };
}

/** 필터 문자열 안의 파일 경로: C:\a\b.ttf → C\:/a/b.ttf */
const filterPath = (p: string) => path.resolve(p).replace(/\\/g, '/').replace(/:/g, '\\:');

/**
 * 영상 필터.
 * - 기본: 마지막 그림을 영상 끝까지 늘린다 (tpad)
 * - 진행 막대: 차오르는 막대(막대 칸만 잘라 색 띠를 시간에 맞춰 밀어 넣음)와 지난 시간(drawtext).
 *   막대 바탕과 전체 시간은 drawFrame 이 PNG 에 이미 그렸다
 * - 비주얼라이저: 입력 1(완성된 오디오)에서 showfreqs(막대) / showwaves(파형)를 만들어 겹친다
 */
function videoFilter(
  doc: ProjectDoc,
  layout: FrameLayout | null,
  o: { width: number; height: number; fps: number; total: number },
  audioInput: boolean,
  /** 배경 영상 바탕 (videoBase). 있으면 단색 바탕 대신 이것 위에 그림을 겹친다 */
  base: { inputs: string[]; chain: string[] } | null = null
): string[] {
  // 마지막 곡 화면을 영상 끝까지 채운다: concat 은 마지막 그림의 duration 을 영상 길이로 채우지 않아서
  // 영상 트랙이 마지막 곡 시작에서 끝나 버렸다 (6초 영상에 3초 분량 — 2026-11-29 테스트가 잡아낸 버그).
  // tpad 는 요청받을 때마다 한 장씩 복제하므로 메모리가 일정하다 (10분 마지막 곡: 최대 34MB). 길이는 -t 로 자른다.
  const pad = 'tpad=stop_mode=clone:stop=-1';
  const pl = doc.progressLayer;
  const bar = pl?.visible && o.total > 0 ? layout?.progressBar : null;
  const viz = audioInput && doc.visualizerLayer?.visible ? layout?.visualizer : null;
  if (!bar && !viz && !base) return ['-vf', `${pad},format=yuv420p`];

  const k = o.width / baseFrame(doc.output).width;
  const hex = (c: string) => `0x${c.slice(1)}`;
  /** 기준 화면 좌표의 사각형 → 출력 픽셀. YUV 4:2:0 이라 위치·크기를 짝수로 맞춘다 (홀수면 crop 이 한 칸 밀린다) */
  const even = (n: number) => 2 * Math.round(n / 2);
  const px = (r: { x: number; y: number; w: number; h: number }) => {
    const x = Math.min(o.width - 2, Math.max(0, even(r.x * k)));
    const y = Math.min(o.height - 2, Math.max(0, even(r.y * k)));
    return { x, y, w: Math.max(2, Math.min(o.width - x, even(r.w * k))), h: Math.max(2, Math.min(o.height - y, even(r.h * k))) };
  };

  const chain = [
    // 입력(concat)은 그림이 바뀔 때만 프레임이 있어 필터의 t 가 그 사이에 멈춘다. 그래서 30fps 단색 바탕을 주 입력으로 두고
    // 그림을 겹친다 (overlay 는 마지막 그림만 들고 있어 메모리가 일정하다. fps 필터는 긴 정지 화면에서 메모리가 터진다).
    // 전부 YUV 4:2:0 으로 처리한다: RGB 로 겹치면 프레임마다 색 변환을 해서 3배 느리다 (2분 영상 측정: RGB 7배속, YUV 21배속)
    ...(base ? base.chain : [`color=c=black:s=${o.width}x${o.height}:r=${o.fps},format=yuv420p[cv]`]),
    // 그림의 투명한 곳(배경 영상 자리)이 비치도록 알파를 지킨다
    `[0:v]format=yuva420p[img]`,
    `[cv][img]overlay=format=yuv420:eof_action=repeat[v0]`
  ];
  let cur = 'v0';

  if (viz) {
    const v = doc.visualizerLayer;
    const r = px(viz);
    const draw =
      v.style === 'wave'
        ? `showwaves=s=${r.w}x${r.h}:mode=cline:rate=${o.fps}:colors=${hex(v.color)}`
        : `showfreqs=s=${r.w}x${r.h}:mode=bar:ascale=log:fscale=log:win_size=2048:colors=${hex(v.color)}`;
    chain.push(
      // 스테레오면 두 번째 채널이 기본색(흰색)으로 겹쳐 그려진다 → 모노로 합쳐서 한 색으로
      `[1:a]aformat=channel_layouts=mono,${draw},format=rgba,colorchannelmixer=aa=${v.opacity}[viz]`,
      `[${cur}][viz]overlay=${r.x}:${r.y}:format=yuv420:eof_action=repeat[v1]`
    );
    cur = 'v1';
  }

  if (bar) {
    const b = px(bar);
    chain.push(
      `[${cur}]split[base][r]`,
      `[r]crop=${b.w}:${b.h}:${b.x}:${b.y}[reg]`,
      `color=c=${hex(pl.color)}:s=${b.w}x${b.h}:r=${o.fps},format=yuv420p[fill]`,
      // 막대 칸 크기의 색 띠를 왼쪽 밖에서 시간에 비례해 밀어 넣는다 = 차오르는 막대
      `[reg][fill]overlay=x='-w+W*t/${o.total}':shortest=1:format=yuv420[regf]`
    );
    let last = `[base][regf]overlay=${b.x}:${b.y}:format=yuv420`;
    const e = layout?.elapsed;
    if (pl.showTime && e) {
      const file = filterPath(fontFile(pl.font, actualWeight(pl.font, 400)));
      const size = Math.round(e.size * k);
      const sh = pl.shadow ? `:shadowcolor=black@0.6:shadowx=0:shadowy=${Math.max(1, Math.round(size * 0.04))}` : '';
      const two = '\\:d\\:2';
      const ms = `%{eif\\:floor(t/60)\\:d}\\:%{eif\\:mod(floor(t)\\,60)${two}}`;
      const hms = `%{eif\\:floor(t/3600)\\:d}\\:%{eif\\:mod(floor(t/60)\\,60)${two}}\\:%{eif\\:mod(floor(t)\\,60)${two}}`;
      // 지난 시간: drawFrame 의 formatTime 과 같은 모양 (1시간 전 m:ss, 이후 h:mm:ss). 글자 기준선을 drawFrame 과 맞춘다
      const dt = (text: string, enable: string) =>
        `drawtext=fontfile='${file}':fontsize=${size}:fontcolor=${hex(pl.timeColor)}:x=${Math.round(e.x * k)}:y=${Math.round(e.baseline * k)}-ascent${sh}:text='${text}':enable='${enable}'`;
      last += `,${dt(ms, 'lt(t\\,3600)')}`;
      if (o.total >= 3600) last += `,${dt(hms, 'gte(t\\,3600)')}`;
    }
    chain.push(`${last}[v2]`);
    cur = 'v2';
  }

  chain.push(`[${cur}]format=yuv420p[vout]`);
  return ['-filter_complex', chain.join(';'), '-map', '[vout]'];
}

/** 가사 영상의 구간별 배경: 프레임 계획을 따라 배경이 바뀌는 곳에서 나눈다 (합이 정확히 total 이 되게 마지막 구간을 맞춘다) */
function lyricsSegments(doc: ProjectDoc, plan: readonly { duration: number; state: { current: number } }[], total: number) {
  const out: { bg: ReturnType<typeof effectiveBackground>; duration: number; at: number }[] = [];
  for (const p of plan) {
    const at = lyricsBackgroundLine(doc, p.state.current);
    const last = out[out.length - 1];
    if (last && last.at === at) last.duration += p.duration;
    else out.push({ bg: effectiveBackground(doc, p.state.current), duration: p.duration, at });
  }
  if (out.length === 0) return [{ bg: doc.background, duration: total }];
  let used = 0;
  out.forEach((s, i) => {
    s.duration = i === out.length - 1 ? r3(Math.max(0.001, total - used)) : r3(s.duration);
    used += s.duration;
  });
  return out;
}

/**
 * 배경 영상 바탕 (영상이 들어간 곡이 하나라도 있을 때). 곡 구간마다 그 곡의 배경 영상(없으면 배경색)을 이어 붙인다.
 * - 같은 영상·같은 설정이 이어지는 곡들은 한 구간으로 합쳐 영상이 곡마다 처음부터 다시 시작하지 않게 한다
 * - 영상은 끝까지 가면 처음부터 반복 (-stream_loop -1), 구간 길이에서 자른다
 * - 맞추기·확대·위치는 drawFrame 의 backgroundRect 와 같은 규칙 (cover: 넘치는 쪽을 focus 비율로 자름, contain: 남는 곳을 focus 비율로 채움)
 * - 흐리게: canvas blur(px) 와 같은 표준편차의 gblur. 어둡게는 drawFrame 이 그림에 반투명 검정으로 이미 칠했다
 */
function videoBase(
  doc: ProjectDoc,
  videoPaths: Map<string, string>,
  o: { width: number; height: number; fps: number; total: number },
  firstInput: number,
  plan: readonly { duration: number; state: { current: number } }[]
): { inputs: string[]; chain: string[] } | null {
  const k = o.width / baseFrame(doc.output).width;
  type Seg = { bg: ReturnType<typeof effectiveBackground>; duration: number };
  const raw: Seg[] =
    doc.kind === 'lyrics'
      ? lyricsSegments(doc, plan, o.total)
      : doc.tracks.map((t, i) => ({ bg: effectiveBackground(doc, i), duration: r3(slotDuration(t)) }));
  if (!raw.some((s) => s.bg.videoAssetId && videoPaths.has(s.bg.videoAssetId))) return null;
  const keyOf = (s: Seg) =>
    s.bg.videoAssetId && videoPaths.has(s.bg.videoAssetId)
      ? JSON.stringify([s.bg.videoAssetId, s.bg.fit, s.bg.zoom, s.bg.focusX, s.bg.focusY, s.bg.blur, s.bg.color])
      : `color:${s.bg.color}`;
  const segs: Seg[] = [];
  for (const s of raw) {
    const prev = segs[segs.length - 1];
    if (prev && keyOf(prev) === keyOf(s)) prev.duration = r3(prev.duration + s.duration);
    else segs.push({ ...s });
  }

  const inputs: string[] = [];
  const chain: string[] = [];
  const hex = (c: string) => `0x${c.slice(1)}`;
  const even = (n: number) => Math.max(2, 2 * Math.round(n / 2));
  segs.forEach((s, i) => {
    const d = s.duration.toFixed(3);
    const path = s.bg.videoAssetId ? videoPaths.get(s.bg.videoAssetId) : undefined;
    if (!path) {
      chain.push(`color=c=${hex(s.bg.color)}:s=${o.width}x${o.height}:r=${o.fps}:d=${d},format=yuv420p,setsar=1[bg${i}]`);
      return;
    }
    const idx = firstInput + inputs.filter((a) => a === '-i').length;
    inputs.push('-stream_loop', '-1', '-i', path);
    const bw = even(o.width * s.bg.zoom);
    const bh = even(o.height * s.bg.zoom);
    const fit = s.bg.fit === 'cover' ? 'increase' : 'decrease';
    const f = [
      'setpts=PTS-STARTPTS',
      `fps=${o.fps}`,
      `scale=${bw}:${bh}:force_original_aspect_ratio=${fit}:force_divisible_by=2`,
      `crop=w='min(iw,${o.width})':h='min(ih,${o.height})':x='(iw-ow)*${s.bg.focusX}':y='(ih-oh)*${s.bg.focusY}'`,
      `pad=${o.width}:${o.height}:x='(ow-iw)*${s.bg.focusX}':y='(oh-ih)*${s.bg.focusY}':color=${hex(s.bg.color)}`
    ];
    if (s.bg.blur > 0) f.push(`gblur=sigma=${(s.bg.blur * k).toFixed(2)}`);
    f.push(`trim=duration=${d}`, 'setpts=PTS-STARTPTS', 'format=yuv420p', 'setsar=1');
    chain.push(`[${idx}:v]${f.join(',')}[bg${i}]`);
  });
  chain.push(`${segs.map((_, i) => `[bg${i}]`).join('')}concat=n=${segs.length}:v=1:a=0[cv]`);
  return { inputs, chain };
}
