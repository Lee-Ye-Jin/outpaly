import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { LibraryTrack, TrackDto } from '@outpaly/shared';
import { formatTime } from '@outpaly/editor-core';
import { ApiRequestError } from '../../services/api.ts';
import { libraryApi } from '../../services/library-api.ts';

const field = 'min-h-11 rounded-lg border border-line-strong bg-ink px-3 text-[15px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/30';

interface SearchError {
  code: string;
  message: string;
}

/** 무료 음원(Jamendo) 검색 창: 미리 듣고, 마음에 들면 내 음악에 추가 */
export function LibraryDialog(props: { open: boolean; onClose: () => void; onImported: (track: TrackDto) => void }) {
  const { open, onClose, onImported } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const reqRef = useRef<AbortController | null>(null);
  const titleId = useId();
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const [tracks, setTracks] = useState<LibraryTrack[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<SearchError | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [importedIds, setImportedIds] = useState<Set<string>>(() => new Set());
  const [importError, setImportError] = useState<string | null>(null);

  const stopAudio = useCallback(() => {
    const a = audioRef.current;
    if (a) {
      a.pause();
      a.removeAttribute('src');
      a.load();
    }
    setPlayingId(null);
  }, []);

  const load = useCallback(async (query: string, p: number) => {
    reqRef.current?.abort();
    const ctrl = new AbortController();
    reqRef.current = ctrl;
    setLoading(true);
    setSearchError(null);
    try {
      const r = await libraryApi.search({ q: query, page: p }, ctrl.signal);
      setTracks((prev) => (p === 1 ? r.tracks : [...prev, ...r.tracks.filter((t) => !prev.some((x) => x.id === t.id))]));
      setHasMore(r.hasMore);
      setPage(p);
      setLoading(false);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setSearchError({
        code: e instanceof ApiRequestError ? e.code : 'UNKNOWN',
        message: e instanceof ApiRequestError ? e.message : '음원을 불러오지 못했어요.'
      });
      if (p === 1) {
        setTracks([]);
        setHasMore(false);
      }
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      setInput('');
      setQ('');
      setTracks([]);
      setImportError(null);
      void load('', 1);
    }
    if (!open && d.open) {
      d.close();
      reqRef.current?.abort();
      stopAudio();
    }
  }, [open, load, stopAudio]);

  useEffect(
    () => () => {
      reqRef.current?.abort();
      audioRef.current?.pause();
    },
    []
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    const next = input.trim();
    stopAudio();
    setQ(next);
    void load(next, 1);
  }

  function togglePlay(t: LibraryTrack) {
    const a = audioRef.current;
    if (!a) return;
    if (playingId === t.id) {
      a.pause();
      return;
    }
    a.src = t.previewUrl;
    setPlayingId(t.id);
    a.play().catch(() => {
      setPlayingId(null);
      setImportError('미리 듣기를 재생하지 못했어요.');
    });
  }

  async function doImport(t: LibraryTrack) {
    setImportingId(t.id);
    setImportError(null);
    try {
      const { track } = await libraryApi.import({ id: t.id });
      setImportedIds((prev) => new Set(prev).add(t.id));
      onImported(track);
    } catch (e) {
      setImportError(e instanceof ApiRequestError ? e.message : '추가하지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setImportingId(null);
    }
  }

  const iconBtn = 'flex size-11 shrink-0 items-center justify-center rounded-lg text-text-2 hover:bg-line hover:text-text';

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-[min(40rem,calc(100vw-2rem))] rounded-2xl border border-line bg-panel p-0 text-text backdrop:bg-black/60"
    >
      {open && (
        <div className="flex max-h-[calc(100dvh-2rem)] flex-col gap-3 p-4 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <h2 id={titleId} className="text-lg font-semibold">
              무료 음원 찾기
            </h2>
            <button type="button" onClick={onClose} aria-label="닫기" className={iconBtn}>
              ✕
            </button>
          </div>

          <form onSubmit={submit} className="flex gap-2">
            <input
              type="search"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="제목·아티스트·분위기 (비우면 이번 주 인기곡)"
              aria-label="무료 음원 검색"
              className={`${field} min-w-0 flex-1`}
            />
            <button type="submit" disabled={loading} className="min-h-11 shrink-0 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-60">
              검색
            </button>
          </form>

          {importError && (
            <p role="alert" className="text-sm text-warn">
              {importError}
            </p>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto">
            {searchError?.code === 'LIBRARY_NOT_CONFIGURED' && (
              <div className="rounded-xl border border-warn/40 bg-panel-2 p-4 text-sm">
                <p className="font-medium">무료 음원 검색을 쓰려면 서버 설정이 필요해요. (Jamendo 개발자 키)</p>
                <p className="mt-1 text-text-2">{searchError.message}</p>
              </div>
            )}
            {searchError && searchError.code !== 'LIBRARY_NOT_CONFIGURED' && (
              <p role="alert" className="text-sm text-warn">
                {searchError.message}
              </p>
            )}
            {!searchError && !loading && tracks.length === 0 && <p className="py-6 text-center text-sm text-text-3">검색 결과가 없어요.</p>}
            {tracks.length > 0 && (
              <ul className="flex flex-col gap-2">
                {tracks.map((t) => {
                  const playing = playingId === t.id;
                  const added = importedIds.has(t.id);
                  const importing = importingId === t.id;
                  return (
                    <li key={t.id} className="flex items-center gap-2 rounded-xl border border-line bg-panel-2 px-2 py-1.5">
                      <button
                        type="button"
                        onClick={() => togglePlay(t)}
                        aria-label={playing ? `${t.title} 멈추기` : `${t.title} 미리 듣기`}
                        aria-pressed={playing}
                        className={`${iconBtn} ${playing ? 'bg-accent text-accent-ink hover:bg-accent hover:text-accent-ink' : ''}`}
                      >
                        {playing ? (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                            <path d="M6 4h4v16H6zM14 4h4v16h-4z" />
                          </svg>
                        ) : (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                            <path d="M7 4l13 8-13 8z" />
                          </svg>
                        )}
                      </button>
                      {t.imageUrl ? (
                        <img src={t.imageUrl} alt="" loading="lazy" className="size-10 shrink-0 rounded-md bg-line object-cover" />
                      ) : (
                        <div className="size-10 shrink-0 rounded-md bg-line" aria-hidden />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{t.title}</p>
                        <p className="truncate text-xs text-text-3">
                          {t.artist} · {formatTime(t.duration)}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span
                            title={t.rights === 'CC_BY_NC' ? '비상업적 이용만 — 수익 창출 채널에 쓰면 안 돼요' : undefined}
                            className={`max-w-full truncate rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                              t.rights === 'CC_BY_NC' ? 'border-warn/40 text-warn' : 'border-line-strong text-ok'
                            }`}
                          >
                            {t.licenseName}
                          </span>
                          <a href={t.shareUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-accent underline">
                            출처
                          </a>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void doImport(t)}
                        disabled={added || importingId !== null}
                        className="min-h-11 shrink-0 rounded-lg border border-line-strong px-3 text-sm font-semibold hover:bg-line disabled:opacity-60"
                      >
                        {importing ? '추가 중…' : added ? '추가됨 ✓' : '추가'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {loading && <p className="py-3 text-center text-sm text-text-3">불러오는 중…</p>}
            {hasMore && !loading && (
              <button
                type="button"
                onClick={() => void load(q, page + 1)}
                className="mt-2 min-h-11 w-full rounded-lg border border-line-strong text-sm font-semibold hover:bg-panel-2"
              >
                더 보기
              </button>
            )}
          </div>

          <p className="text-xs leading-relaxed text-text-3">
            Jamendo의 CC 라이선스 곡이에요. 추가하면 사용 권리와 출처 표시 문구가 함께 저장돼요. 영상 설명란에 출처를 꼭 적어 주세요. 변형 금지(ND) 곡은 영상에 쓸 수 없어서
            보이지 않아요.
          </p>
        </div>
      )}
      <audio ref={audioRef} preload="none" onPause={() => setPlayingId(null)} onEnded={() => setPlayingId(null)} />
    </dialog>
  );
}
