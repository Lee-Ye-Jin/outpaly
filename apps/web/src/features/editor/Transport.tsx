import type { ReactNode } from 'react';
import type { ProjectTrackDoc } from '@outpaly/shared';
import { formatTime, totalDuration } from '@outpaly/editor-core';

interface Props {
  /** 재생 줄 아래에 들어갈 것 (타임라인) */
  children?: ReactNode;
  /** 재생 줄 오른쪽 끝에 붙는 버튼 (핸드폰: 타임라인 펼치기) */
  actions?: ReactNode;
  tracks: ProjectTrackDoc[];
  playing: boolean;
  time: number;
  index: number;
  error: string | null;
  onToggle: () => void;
  onSeek: (t: number) => void;
}

/** 재생 버튼 + 시간 + 곡 제목 (아래에 타임라인) */
export function Transport({ tracks, playing, time, index, error, onToggle, children, actions }: Props) {
  const total = totalDuration(tracks);
  const current = tracks[index];
  const disabled = tracks.length === 0;

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-2.5">
      <div className="flex items-center gap-3.5">
        <button
          type="button"
          onClick={onToggle}
          disabled={disabled}
          aria-label={playing ? '일시정지' : '재생'}
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-text text-ink disabled:opacity-40"
        >
          {playing ? (
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
              <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />
              <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
              <path d="M8 5v14l11-7z" fill="currentColor" />
            </svg>
          )}
        </button>
        <span className="shrink-0 whitespace-nowrap text-[13px] tabular-nums">
          {formatTime(time)}
          <span className="text-text-3"> / {formatTime(total)}</span>
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-text-2">{current ? `${index + 1}. ${current.displayTitle}` : ''}</span>
        {error && (
          <span role="alert" className="ml-auto text-xs text-warn">
            {error}
          </span>
        )}
        {actions}
      </div>

      {children}
    </div>
  );
}
