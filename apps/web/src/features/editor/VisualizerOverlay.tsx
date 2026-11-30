// 미리보기 위에 겹치는 오디오 비주얼라이저 (Web Audio AnalyserNode).
// MP4 는 FFmpeg showfreqs(로그 주파수·로그 크기 막대) / showwaves(파형)로 그리므로, 같은 칸·색·축척으로 비슷하게 그린다.
// 재생 중이 아니면 위치를 볼 수 있도록 예시 모양을 흐리게 그린다.

import { useEffect, useRef } from 'react';
import type { ProjectSettings } from '@outpaly/shared';

interface Props {
  layer: ProjectSettings['visualizerLayer'];
  playing: boolean;
  analyser: () => AnalyserNode | null;
}

/** 멈췄을 때 보여 주는 예시 스펙트럼 (0~1) */
const sample = (r: number) => Math.max(0, Math.exp(-((r - 0.2) ** 2) / 0.01) * 0.8 + Math.exp(-((r - 0.45) ** 2) / 0.02) * 0.45 + 0.08 * (1 - r));

export function VisualizerOverlay({ layer, playing, analyser }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const analyserRef = useRef(analyser);
  analyserRef.current = analyser;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !layer.visible) return;
    let raf = 0;
    let freq: Uint8Array<ArrayBuffer> | null = null;
    let wave: Uint8Array<ArrayBuffer> | null = null;

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const g = canvas.getContext('2d');
      if (!g) return;
      g.clearRect(0, 0, w, h);
      g.fillStyle = layer.color;
      g.strokeStyle = layer.color;
      const an = playing ? analyserRef.current() : null;
      g.globalAlpha = an ? layer.opacity : layer.opacity * 0.35;

      if (layer.style === 'wave') {
        g.lineWidth = Math.max(1, dpr);
        g.beginPath();
        if (an) {
          wave ??= new Uint8Array(an.fftSize);
          an.getByteTimeDomainData(wave);
          for (let x = 0; x < w; x++) {
            const v = (wave[Math.floor((x / w) * wave.length)]! - 128) / 128;
            const y = h / 2 - v * (h / 2);
            if (x === 0) g.moveTo(x, y);
            else g.lineTo(x, y);
          }
        } else {
          for (let x = 0; x < w; x++) {
            const y = h / 2 - Math.sin(x / (w / 12)) * Math.sin(x / (w / 2.3)) * h * 0.35;
            if (x === 0) g.moveTo(x, y);
            else g.lineTo(x, y);
          }
        }
        g.stroke();
      } else {
        // 로그 주파수 축 (20Hz ~ 나이퀴스트), 막대는 아래에서 위로
        const rate = an?.context.sampleRate ?? 48000;
        const nyq = rate / 2;
        if (an) {
          freq ??= new Uint8Array(an.frequencyBinCount);
          an.getByteFrequencyData(freq);
        }
        const step = Math.max(1, Math.round(2 * dpr));
        for (let x = 0; x < w; x += step) {
          const r = x / w;
          let v: number;
          if (an && freq) {
            const f = 20 * (nyq / 20) ** r;
            v = freq[Math.min(freq.length - 1, Math.floor((f / nyq) * freq.length))]! / 255;
          } else v = sample(r);
          const bh = v * h;
          g.fillRect(x, h - bh, step, bh);
        }
      }
      g.globalAlpha = 1;
      if (playing) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [layer, playing]);

  if (!layer.visible) return null;
  const b = layer.box;
  return (
    <canvas
      ref={ref}
      aria-hidden
      className="pointer-events-none absolute"
      style={{
        left: `${b.x * 100}%`,
        top: `${b.y * 100}%`,
        width: `${Math.min(b.width, 1 - b.x) * 100}%`,
        height: `${Math.min(b.height, 1 - b.y) * 100}%`
      }}
    />
  );
}
