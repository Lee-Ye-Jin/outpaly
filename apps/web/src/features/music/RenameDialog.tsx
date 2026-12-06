import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { TrackDto } from '@outpaly/shared';
import { ApiRequestError } from '../../services/api.ts';
import { tracksApi } from '../../services/tracks-api.ts';

const field = 'min-h-11 rounded-lg border border-line-strong bg-ink px-3 text-[15px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/30';

/** 제목·아티스트를 한 번에 바꾸는 창. 프로젝트 안에서 따로 정한 곡 제목은 그대로 둔다 */
export function RenameDialog(props: { track: TrackDto | null; onClose: () => void; onRenamed: (track: TrackDto) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = props.track !== null;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => {
    if (!props.track) return;
    setTitle(props.track.title);
    setArtist(props.track.artist ?? '');
    setError(null);
  }, [props.track]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!props.track) return;
    setPending(true);
    setError(null);
    try {
      const { track } = await tracksApi.rename(props.track.id, { title, artist: artist.trim() || null });
      props.onRenamed(track);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : '이름을 바꾸지 못했어요.');
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={props.onClose}
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-line bg-panel p-0 text-text backdrop:bg-black/60"
    >
      {open && (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4 p-6">
          <h2 id={titleId} className="text-lg font-semibold">
            이름 바꾸기
          </h2>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            제목
            <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus className={field} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            아티스트 (비워도 돼요)
            <input value={artist} maxLength={200} onChange={(e) => setArtist(e.target.value)} className={field} />
          </label>
          <p className="text-xs text-text-3">프로젝트 안에서 따로 바꿔 둔 곡 제목은 그대로예요.</p>
          {error && (
            <p role="alert" className="text-sm text-warn">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={props.onClose} className="min-h-11 rounded-lg border border-line-strong px-4 text-sm font-semibold hover:bg-panel-2">
              취소
            </button>
            <button type="submit" disabled={pending || !title.trim()} className="min-h-11 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-60">
              {pending ? '저장 중…' : '저장'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
