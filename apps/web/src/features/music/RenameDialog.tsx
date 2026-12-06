import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { TRACK_RIGHTS, TRACK_RIGHTS_LABEL, needsCredit, type TrackDto, type TrackRights } from '@outpaly/shared';
import { ApiRequestError } from '../../services/api.ts';
import { tracksApi } from '../../services/tracks-api.ts';

const field = 'min-h-11 rounded-lg border border-line-strong bg-ink px-3 text-[15px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/30';

function rightsHint(r: TrackRights): { text: string; warn: boolean } | null {
  switch (r) {
    case 'UNKNOWN':
      return { text: '영상에 쓸 권리가 있는지 확인해 주세요. 파일을 가지고 있다고 영상에 쓸 권리가 생기지는 않아요.', warn: true };
    case 'CC_BY':
    case 'CC_BY_SA':
      return { text: '영상 설명란에 출처를 적어야 해요. MP4 화면에서 출처 문구를 복사할 수 있어요.', warn: false };
    case 'CC_BY_NC':
      return { text: '수익 창출 채널·광고 영상에는 쓸 수 없어요.', warn: true };
    default:
      return null;
  }
}

/** 곡 정보 창: 제목·아티스트·원곡 링크·사용 권리·출처 표시 문구. 프로젝트 안에서 따로 정한 곡 제목은 그대로 둔다 */
export function RenameDialog(props: { track: TrackDto | null; onClose: () => void; onRenamed: (track: TrackDto) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [rights, setRights] = useState<TrackRights>('UNKNOWN');
  const [credit, setCredit] = useState('');
  const [pending, setPending] = useState(false);
  const [looking, setLooking] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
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
    setSourceUrl(props.track.sourceUrl ?? '');
    setRights(props.track.rights);
    setCredit(props.track.credit ?? '');
    setError(null);
    setLookupError(null);
  }, [props.track]);

  async function lookup() {
    setLooking(true);
    setLookupError(null);
    try {
      const r = await tracksApi.lookupLink({ url: sourceUrl.trim() });
      setTitle(r.title);
      if (r.artist) setArtist(r.artist);
      setSourceUrl(r.sourceUrl);
    } catch (err) {
      setLookupError(err instanceof ApiRequestError ? err.message : '링크를 읽지 못했어요.');
    } finally {
      setLooking(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!props.track) return;
    setPending(true);
    setError(null);
    try {
      const { track } = await tracksApi.rename(props.track.id, {
        title,
        artist: artist.trim() || null,
        rights,
        sourceUrl: sourceUrl.trim() || null,
        credit: credit.trim() || null
      });
      props.onRenamed(track);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : '저장하지 못했어요.');
    } finally {
      setPending(false);
    }
  }

  const hint = rightsHint(rights);
  const showCredit = needsCredit(rights) || rights === 'LICENSED' || credit !== '';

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
        <form onSubmit={(e) => void submit(e)} className="flex max-h-[calc(100dvh-2rem)] flex-col gap-4 overflow-y-auto p-6">
          <h2 id={titleId} className="text-lg font-semibold">
            곡 정보
          </h2>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            제목
            <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus className={field} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            아티스트 (비워도 돼요)
            <input value={artist} maxLength={200} onChange={(e) => setArtist(e.target.value)} className={field} />
          </label>
          <p className="-mt-2 text-xs text-text-3">프로젝트 안에서 따로 바꿔 둔 곡 제목은 그대로예요.</p>

          <div className="flex flex-col gap-1.5">
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              원곡 링크 (선택)
              <input
                type="url"
                value={sourceUrl}
                maxLength={500}
                placeholder="https://youtu.be/…"
                onChange={(e) => setSourceUrl(e.target.value)}
                className={field}
              />
            </label>
            <button
              type="button"
              onClick={() => void lookup()}
              disabled={looking || !sourceUrl.trim()}
              className="min-h-11 self-start rounded-lg border border-line-strong px-3 text-sm font-semibold hover:bg-panel-2 disabled:opacity-50"
            >
              {looking ? '읽는 중…' : '링크에서 제목·가수 채우기'}
            </button>
            {lookupError && (
              <p role="alert" className="text-sm text-warn">
                {lookupError}
              </p>
            )}
            <p className="text-xs text-text-3">유튜브·스포티파이 링크에서는 제목과 가수만 읽어 와요. 음원은 직접 올린 파일을 써요.</p>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              사용 권리
              <select value={rights} onChange={(e) => setRights(e.target.value as TrackRights)} className={field}>
                {TRACK_RIGHTS.map((r) => (
                  <option key={r} value={r}>
                    {TRACK_RIGHTS_LABEL[r]}
                  </option>
                ))}
              </select>
            </label>
            {hint && <p className={`text-xs ${hint.warn ? 'text-warn' : 'text-text-3'}`}>{hint.text}</p>}
          </div>

          {showCredit && (
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              출처 표시 문구 (선택)
              <textarea
                value={credit}
                maxLength={300}
                rows={2}
                placeholder="예: Music by 작가 이름 — 라이선스 페이지의 표기를 그대로 적어 주세요"
                onChange={(e) => setCredit(e.target.value)}
                className={`${field} min-h-0 py-2`}
              />
            </label>
          )}
          <p className="text-xs text-text-3">법적 판단이 아니라 실수를 줄이기 위한 기록이에요.</p>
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
