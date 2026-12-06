import { useEffect, useId, useRef } from 'react';
import type { LyricLine, ProjectSettings } from '@outpaly/shared';
import { BackgroundSection } from './BackgroundSection.tsx';

type Bg = ProjectSettings['background'];

/** 가사 줄부터 바뀌는 배경 편집 창. 바꾸는 즉시 미리보기에 반영돼요 */
export function SectionBackgroundDialog(props: {
  /** 편집 중인 줄 (없으면 닫힘) */
  line: LyricLine | null;
  /** 1부터 세는 줄 번호 */
  number: number;
  onChange: (patch: Partial<Bg>) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const open = props.line !== null;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const line = props.line;
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={props.onClose}
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
      className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-2xl border border-line bg-panel p-0 text-text backdrop:bg-black/60"
    >
      {line && line.background && (
        <div className="flex max-h-[calc(100dvh-2rem)] flex-col gap-4 overflow-y-auto p-6">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold">
              {props.number}번째 줄부터 배경
            </h2>
            <p className="truncate text-sm text-text-3">{line.text || '(간주)'}</p>
          </div>
          {line.time === null && (
            <p role="status" className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs">
              싱크를 맞춰야 이 줄에서 배경이 바뀌어요.
            </p>
          )}
          <BackgroundSection bg={line.background} onChange={props.onChange} />
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={props.onClear} className="min-h-11 rounded-lg px-3 text-sm text-text-2 hover:bg-panel-2 hover:text-text">
              배경 바꾸기 해제
            </button>
            <button
              type="button"
              onClick={props.onClose}
              className="min-h-11 rounded-lg bg-accent px-5 text-sm font-semibold text-accent-ink hover:brightness-110"
            >
              완료
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
