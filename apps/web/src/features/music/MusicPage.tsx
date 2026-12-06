// 내 음악: 프로젝트를 열지 않고도 곡을 올리고(폰에서 먼저), 이름을 고치고, 지우는 곳.
// 올린 곡은 에디터의 "내 음악에서 추가"에서 그대로 쓴다.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { AUDIO_ACCEPT_ATTR, TRACK_RIGHTS_BADGE, formatBytes, type StorageUsage, type TrackDto } from '@outpaly/shared';
import { formatTime } from '@outpaly/editor-core';
import { AppHeader } from '../../components/AppHeader.tsx';
import { ConfirmDialog, PromptDialog } from '../../components/Dialog.tsx';
import { StorageMeter } from '../../components/StorageMeter.tsx';
import { ApiRequestError } from '../../services/api.ts';
import { tracksApi } from '../../services/tracks-api.ts';
import { trashApi } from '../../services/trash-api.ts';
import { useUploads } from '../editor/useUploads.ts';
import { LibraryDialog } from './LibraryDialog.tsx';
import { RenameDialog } from './RenameDialog.tsx';

const messageOf = (e: unknown, fallback: string) => (e instanceof ApiRequestError ? e.message : fallback);
const iconBtn = 'flex size-10 shrink-0 items-center justify-center rounded-lg text-text-2 hover:bg-line hover:text-text';

export function MusicPage() {
  const [tracks, setTracks] = useState<TrackDto[] | null>(null);
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<TrackDto | null>(null);
  const [deleting, setDeleting] = useState<TrackDto | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkPending, setLinkPending] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const reload = useCallback(async () => {
    try {
      const [t, u] = await Promise.all([tracksApi.list(), trashApi.usage()]);
      setTracks(t.tracks);
      setUsage(u.storage);
    } catch (e) {
      setError(messageOf(e, '음악 목록을 불러오지 못했어요.'));
    }
  }, []);
  useEffect(() => void reload(), [reload]);

  // 올린 곡은 목록 맨 위에 바로 넣고, 용량 표시는 서버 값으로 다시 읽는다
  const { items, start, dismiss } = useUploads(
    useCallback(async (added: TrackDto[]) => {
      setTracks((prev) => (prev ? [...added.slice().reverse(), ...prev] : prev));
      try {
        setUsage((await trashApi.usage()).storage);
      } catch {
        // 용량 표시만 낡은 채로 둔다
      }
    }, [])
  );

  function pickFiles(list: FileList | null) {
    setNotice(null);
    if (list && list.length > 0) start(Array.from(list));
    if (fileRef.current) fileRef.current.value = ''; // 같은 파일을 다시 골라도 change 가 오게
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    pickFiles(e.dataTransfer.files);
  }

  async function importLink(url: string) {
    setLinkPending(true);
    setLinkError(null);
    try {
      const { track } = await tracksApi.importUrl({ url });
      setTracks((prev) => (prev ? [track, ...prev] : prev));
      setLinkOpen(false);
      setNotice(`가져왔어요: ${track.title}`);
      void trashApi.usage().then((u) => setUsage(u.storage), () => undefined);
    } catch (e) {
      setLinkError(messageOf(e, '링크에서 가져오지 못했어요.'));
    } finally {
      setLinkPending(false);
    }
  }

  function togglePlay(t: TrackDto) {
    const a = audioRef.current;
    if (!a) return;
    if (playingId === t.id) {
      a.pause();
      return;
    }
    a.src = tracksApi.streamUrl(t.id);
    setPlayingId(t.id);
    a.play().catch(() => {
      setPlayingId(null);
      setError('이 곡을 재생하지 못했어요.');
    });
  }

  async function confirmDelete() {
    if (!deleting) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      await tracksApi.remove(deleting.id);
      if (playingId === deleting.id) audioRef.current?.pause();
      setTracks((prev) => prev?.filter((x) => x.id !== deleting.id) ?? null);
      setNotice(`휴지통으로 옮겼어요: ${deleting.title}`);
      setDeleting(null);
      void trashApi.usage().then((u) => setUsage(u.storage), () => undefined);
    } catch (e) {
      // 프로젝트에서 쓰는 중이면 서버가 어느 프로젝트인지 알려 준다 (409)
      setDeleteError(messageOf(e, '휴지통으로 옮기지 못했어요.'));
    } finally {
      setDeletePending(false);
    }
  }

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? (tracks ?? []).filter((t) => `${t.title} ${t.artist ?? ''}`.toLowerCase().includes(q)) : (tracks ?? []);
    return list.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)); // 최신순
  }, [tracks, query]);

  return (
    <div className="min-h-screen">
      <AppHeader />
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-display text-2xl font-bold">내 음악</h1>
            <p className="mt-1 text-sm text-text-2">여기에 올려 두면 프로젝트에서 골라 쓸 수 있어요.</p>
          </div>
          <StorageMeter usage={usage} />
        </div>

        <section
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-4 py-7 text-center ${dragging ? 'border-accent bg-accent/10' : 'border-line-strong bg-panel'}`}
        >
          <input ref={fileRef} type="file" multiple accept={AUDIO_ACCEPT_ATTR} onChange={(e) => pickFiles(e.target.files)} className="sr-only" tabIndex={-1} aria-hidden />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex min-h-14 w-full max-w-xs items-center justify-center gap-2 rounded-xl bg-accent px-5 text-base font-semibold text-accent-ink"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 16V4M7 9l5-5 5 5M4 20h16" />
            </svg>
            음악 파일 고르기
          </button>
          <p className="hidden text-sm text-text-2 sm:block">또는 파일을 여기로 끌어다 놓으세요 (MP3·WAV, 여러 곡 가능)</p>
          <button type="button" onClick={() => { setLinkError(null); setLinkOpen(true); }} className="min-h-11 rounded-lg px-4 text-sm font-semibold text-accent hover:bg-panel-2">
            링크로 가져오기
          </button>
          <button type="button" onClick={() => setLibraryOpen(true)} className="min-h-11 rounded-lg px-4 text-sm font-semibold text-accent hover:bg-panel-2">
            무료 음원 찾기
          </button>
          <p className="max-w-md text-xs leading-relaxed text-text-3">
            폰에서는 &lsquo;파일&rsquo; 앱에 있는 MP3·WAV 를 고르면 돼요. Apple Music·멜론 같은 스트리밍 앱의 곡은 복제 방지가 걸려 있어서 올릴 수 없어요.
          </p>
          <p className="max-w-md text-xs leading-relaxed text-text-3">
            직접 만들었거나 사용 허락을 받은 음원만 올려 주세요. 올린 뒤 &lsquo;곡 정보&rsquo;에서 사용 권리를 표시할 수 있어요.
          </p>
        </section>

        {items.length > 0 && (
          <ul className="flex flex-col gap-2" aria-label="업로드 진행 상황">
            {items.map((it) => (
              <li key={it.id} className="flex items-center gap-3 rounded-xl border border-line bg-panel px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{it.name}</p>
                  {it.status === 'error' ? (
                    <p role="alert" className="text-xs text-warn">
                      {it.error}
                    </p>
                  ) : (
                    <>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded bg-line">
                        <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.round(it.progress * 100)}%` }} />
                      </div>
                      <p className="mt-1 text-xs text-text-3">
                        {it.status === 'waiting' && '기다리는 중'}
                        {it.status === 'uploading' && `올리는 중 ${Math.round(it.progress * 100)}%`}
                        {it.status === 'processing' && '확인하는 중…'}
                        {it.status === 'done' && '올렸어요'}
                      </p>
                    </>
                  )}
                </div>
                {it.status === 'error' && (
                  <button type="button" onClick={() => dismiss(it.id)} aria-label={`${it.name} 오류 닫기`} className={iconBtn}>
                    ✕
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {notice && (
          <p role="status" className="text-sm text-accent">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-warn">
            {error}
          </p>
        )}

        <section className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-base font-semibold">
              올린 곡 {tracks && <span className="text-text-3">{tracks.length}</span>}
            </h2>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="제목·아티스트 검색"
              aria-label="내 음악 검색"
              className="min-h-11 min-w-0 flex-1 rounded-lg border border-line-strong bg-ink px-3 text-[15px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
            />
          </div>
          {tracks === null && !error && <p className="text-sm text-text-3">불러오는 중…</p>}
          {tracks?.length === 0 && <p className="rounded-xl border border-line bg-panel px-4 py-6 text-center text-sm text-text-3">아직 올린 음악이 없어요.</p>}
          {tracks && tracks.length > 0 && shown.length === 0 && <p className="text-sm text-text-3">검색 결과가 없어요.</p>}
          <ul className="flex flex-col gap-2">
            {shown.map((t) => {
              const playing = playingId === t.id;
              return (
                <li key={t.id} className="flex items-center gap-1 rounded-xl border border-line bg-panel px-2 py-1.5">
                  <button
                    type="button"
                    onClick={() => togglePlay(t)}
                    aria-label={`${t.title} ${playing ? '일시정지' : '재생'}`}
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
                  <div className="min-w-0 flex-1 px-1">
                    <p className="truncate text-sm font-medium">{t.title}</p>
                    <p className="truncate text-xs text-text-3">
                      {t.artist ?? '아티스트 없음'} · {formatTime(t.duration)} · {formatBytes(t.sizeBytes)}
                    </p>
                    <button
                      type="button"
                      onClick={() => setRenaming(t)}
                      title="곡 정보에서 사용 권리 바꾸기"
                      className={`mt-0.5 max-w-full truncate rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                        t.rights === 'UNKNOWN' || t.rights === 'CC_BY_NC' ? 'border-warn/40 text-warn' : 'border-line-strong text-ok'
                      }`}
                    >
                      {TRACK_RIGHTS_BADGE[t.rights]}
                    </button>
                  </div>
                  <button type="button" onClick={() => setRenaming(t)} aria-label={`${t.title} 곡 정보`} title="곡 정보" className={iconBtn}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteError(null);
                      setDeleting(t);
                    }}
                    aria-label={`${t.title} 휴지통으로`}
                    title="휴지통으로"
                    className={iconBtn}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                    </svg>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </main>

      {/* 미리듣기는 곡마다 만들지 않고 하나의 오디오로 돌려 쓴다 */}
      <audio
        ref={audioRef}
        preload="none"
        onPause={() => setPlayingId(null)}
        onEnded={() => setPlayingId(null)}
        onError={() => {
          if (audioRef.current?.getAttribute('src')) {
            setPlayingId(null);
            setError('이 곡을 재생하지 못했어요.');
          }
        }}
      />

      <PromptDialog
        open={linkOpen}
        title="링크로 가져오기"
        label="MP3·WAV 파일 링크 (Google Drive·Dropbox 공유 링크 가능)"
        initialValue=""
        confirmLabel={linkPending ? '가져오는 중…' : '가져오기'}
        pending={linkPending}
        error={linkError}
        onSubmit={(v) => void importLink(v)}
        onClose={() => !linkPending && setLinkOpen(false)}
      />
      <LibraryDialog
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        onImported={(track) => {
          setTracks((prev) => (prev ? [track, ...prev] : prev));
          setNotice(`추가했어요: ${track.title}`);
          void trashApi.usage().then((u) => setUsage(u.storage), () => undefined);
        }}
      />
      <RenameDialog
        track={renaming}
        onClose={() => setRenaming(null)}
        onRenamed={(t) => {
          setTracks((prev) => prev?.map((x) => (x.id === t.id ? t : x)) ?? null);
          setRenaming(null);
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        title="휴지통으로 옮길까요?"
        message={deleting ? `'${deleting.title}' 을(를) 휴지통으로 옮겨요. 30일 안에는 휴지통에서 되살릴 수 있어요.` : ''}
        confirmLabel="휴지통으로"
        danger
        pending={deletePending}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onClose={() => !deletePending && setDeleting(null)}
      />
    </div>
  );
}
