// 배경 영상: 올린 파일을 그대로 쓰지 않고 FFmpeg 로 다시 만든다.
// - 아이폰 영상(HEVC·MOV)은 브라우저에 따라 재생되지 않는다 → H.264 MP4 (yuv420p) 로
// - 촬영 위치 같은 메타데이터와 소리를 지운다 (배경이라 소리는 쓰지 않고, 개인정보는 남기지 않는다. 이미지와 같은 이유)
// - 가로·세로 최대 1920, 30fps, 회전 정보는 화면에 반영 (FFmpeg 기본 autorotate)
// - 목록·썸네일용 첫 화면 그림(JPEG)을 함께 만든다

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import ffmpegStatic from 'ffmpeg-static';
import { MAX_VIDEO_SECONDS } from '@outpaly/shared';

export class UnsupportedVideoError extends Error {}

const ffmpegPath = () => process.env.FFMPEG_PATH || (ffmpegStatic as unknown as string);

function run(args: string[], timeoutMs: number): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', ...args], { windowsHide: true });
    let stderr = '';
    p.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-20000)));
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('error', reject);
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stderr });
    });
  });
}

const parseDuration = (s: string) => {
  const m = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};
const parseSize = (s: string) => {
  const m = /Video:.*?, (\d{2,5})x(\d{2,5})/.exec(s);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
};

export interface VideoInfo {
  width: number;
  height: number;
  duration: number;
  size: number;
  posterSize: number;
}

/** input 을 검사하고 out(MP4)·poster(JPEG)로 다시 만든다 */
export async function normalizeVideo(input: string, out: string, poster: string): Promise<VideoInfo> {
  const probe = await run(['-i', input], 30_000);
  const duration = parseDuration(probe.stderr);
  if (!/Stream #\d+:\d+.*Video:/.test(probe.stderr) || duration === null) {
    throw new UnsupportedVideoError('영상 파일을 읽을 수 없어요. 손상됐거나 지원하지 않는 형식이에요.');
  }
  if (duration < 0.5) throw new UnsupportedVideoError('영상이 너무 짧아요 (0.5초 이상).');
  if (duration > MAX_VIDEO_SECONDS + 0.5) {
    throw new UnsupportedVideoError(`배경 영상은 ${MAX_VIDEO_SECONDS / 60}분 이하여야 해요. 반복 재생되니 짧은 클립을 올려 주세요.`);
  }

  const encode = await run(
    [
      '-y',
      '-i', input,
      '-map', '0:v:0',
      '-an',
      '-map_metadata', '-1',
      '-vf', "scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,fps=30,format=yuv420p",
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
      '-movflags', '+faststart',
      out
    ],
    5 * 60_000
  );
  if (encode.code !== 0) throw new UnsupportedVideoError('영상을 변환하지 못했어요. 다른 영상으로 시도해 주세요.');

  const shot = await run(['-y', '-ss', String(Math.min(1, duration / 2)), '-i', out, '-frames:v', '1', '-q:v', '3', poster], 30_000);
  const size = parseSize(shot.stderr);
  if (shot.code !== 0 || !size) throw new UnsupportedVideoError('영상의 첫 화면을 만들지 못했어요.');

  const [o, p] = await Promise.all([fs.stat(out), fs.stat(poster)]);
  return { ...size, duration, size: o.size, posterSize: p.size };
}
