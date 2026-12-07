// 가사 영상 왼쪽 패널: 곡 한 개 + 가사 줄 목록 + 싱크 맞추기
// 가사 시간은 원곡 기준 초. 플레이어는 영상 기준 시간이라 trimStart 를 더하고 뺀다.

import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type ReactNode, type RefObject } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AUDIO_ACCEPT_ATTR, MAX_LYRIC_LINES, PRONOUNCE_LANG_LABEL, effectiveBackground, type LyricLine, type ProjectSettings, type ProjectTrackDoc } from '@outpaly/shared';
import {
  activeLyricIndex,
  clearLyricTimesFrom,
  formatLyricTime,
  formatTime,
  moveLyricText,
  outOfOrderLines,
  parseLrc,
  parsePlainLyrics,
  parseTimeInput,
  playedDuration,
  relinkLyricTimes,
  toLrc
} from '@outpaly/editor-core';
import { ConfirmDialog } from '../../components/Dialog.tsx';
import { ApiRequestError } from '../../services/api.ts';
import { lyricsApi } from '../../services/lyrics-api.ts';
import { restrictToVerticalAxis } from './dnd-modifiers.ts';
import { SectionBackgroundDialog } from './SectionBackgroundDialog.tsx';
import type { UploadItem } from './useUploads.ts';

interface Player {
  playing: boolean;
  /** 영상 기준 재생 위치 (50ms 마다 갱신) */
  time: number;
  /** 지금 정확한 재생 위치 (영상 기준) */
  now: () => number;
  playFrom: (t: number) => void;
  seek: (t: number) => void;
  setRate: (r: number) => void;
}

/** 타임라인 등 밖에서 가사를 고칠 때 쓰는 입구: 같은 되돌리기 기록에 쌓인다 */
export interface LyricsPanelApi {
  change: (lines: LyricLine[], opts?: { coalesce?: string }) => void;
  /** 그 줄부터 바뀌는 배경 편집 창 열기 (없으면 지금 배경을 복사해 만든다) */
  openBackground: (lineIndex: number) => void;
}

interface Props {
  apiRef?: RefObject<LyricsPanelApi | null>;
  track: ProjectTrackDoc | undefined;
  lines: LyricLine[];
  /** 프로젝트 배경 (구간 배경을 처음 만들 때 지금 쓰는 배경을 복사한다) */
  projectBackground: ProjectSettings['background'];
  onChange: (lines: LyricLine[]) => void;
  player: Player;
  /** .lrc 저장 파일 이름·[ti:][ar:] */
  meta: { title: string; artist: string };
  /** .lrc 에 제목·아티스트가 있고 화면 제목이 비어 있으면 채운다 */
  onImportMeta: (title: string | null, artist: string | null) => void;
  uploads: UploadItem[];
  onFiles: (files: File[]) => void;
  onDismissUpload: (id: string) => void;
  onOpenLibrary: () => void;
  onImportUrl: () => void;
  onSelectTrack: () => void;
  onRemoveTrack: () => void;
}

type Snapshot = { lines: LyricLine[]; ids: string[] };

const round2 = (n: number) => Math.round(n * 100) / 100;
let nextId = 0;
const newId = () => `line-${++nextId}`;
const HISTORY_LIMIT = 100;

/** 글자를 입력하는 칸에서는 단축키를 가로채지 않는다 */
const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

export function LyricsPanel(p: Props) {
  const trimStart = p.track?.trimStart ?? 0;
  const videoLength = p.track ? playedDuration(p.track) : 0;
  const [sync, setSync] = useState<number | null>(null);
  const [rate, setRateState] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [textOpen, setTextOpen] = useState(false);
  // 발음·번역 붙여넣기 창 (어느 칸을 채우는지)
  const [trOpen, setTrOpen] = useState<false | 'pronunciation' | 'translation'>(false);
  // 발음·번역 칸: 하나라도 있으면 처음부터 보인다
  const [showTr, setShowTr] = useState(() => p.lines.some((l) => l.translation || l.pronunciation));
  const [pendingImport, setPendingImport] = useState<LyricLine[] | null>(null);
  // 구간 배경 편집 창 (편집 중인 줄 id)
  const [bgEditId, setBgEditId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLOListElement>(null);

  // ---------- 줄 id (끌어서 옮기기·선택용, 저장하지 않음) ----------
  const ids = useRef<string[]>([]);
  // 다른 곳에서 줄 수가 바뀐 경우 (충돌 후 다시 불러오기 등) 새로 매긴다
  if (ids.current.length !== p.lines.length) ids.current = p.lines.map(() => newId());

  // ---------- 되돌리기 ----------
  const undoStack = useRef<Snapshot[]>([]);
  const redoStack = useRef<Snapshot[]>([]);
  const lastCoalesce = useRef<{ key: string; at: number } | null>(null);
  const [, rerender] = useState(0);
  const { lines: currentLines, onChange } = p;

  /**
   * 모든 가사 변경은 여기로: 되돌리기 기록을 남기고 줄 id 를 맞춘다.
   * coalesce: 같은 칸에 글자를 이어서 입력하면 되돌리기 한 번으로 묶는다
   */
  const change = useCallback(
    (lines: LyricLine[], opts: { ids?: string[]; coalesce?: string } = {}) => {
      const now = performance.now();
      const merge = !!opts.coalesce && lastCoalesce.current?.key === opts.coalesce && now - lastCoalesce.current.at < 1500;
      if (!merge) {
        undoStack.current.push({ lines: currentLines, ids: ids.current });
        if (undoStack.current.length > HISTORY_LIMIT) undoStack.current.shift();
      }
      lastCoalesce.current = opts.coalesce ? { key: opts.coalesce, at: now } : null;
      redoStack.current = [];
      ids.current = opts.ids ?? (lines.length === ids.current.length ? ids.current : lines.map(() => newId()));
      onChange(lines);
      rerender((n) => n + 1);
    },
    [currentLines, onChange]
  );

  const restore = useCallback(
    (from: { current: Snapshot[] }, to: { current: Snapshot[] }) => {
      const snap = from.current.pop();
      if (!snap) return;
      to.current.push({ lines: currentLines, ids: ids.current });
      ids.current = snap.ids;
      lastCoalesce.current = null;
      onChange(snap.lines);
      rerender((n) => n + 1);
    },
    [currentLines, onChange]
  );
  const undo = useCallback(() => restore(undoStack, redoStack), [restore]);
  const redo = useCallback(() => restore(redoStack, undoStack), [restore]);

  const bad = outOfOrderLines(p.lines);
  const synced = p.lines.filter((l) => l.time !== null).length;
  /** 지금 미리보기에 떠 있는 줄 (영상과 같은 계산) */
  const onScreen = activeLyricIndex(p.lines, p.player.time + trimStart);
  const selectedIndex = selectedId ? ids.current.indexOf(selectedId) : -1;
  const bgEditIndex = bgEditId ? ids.current.indexOf(bgEditId) : -1;
  const bgEditLine = bgEditIndex >= 0 ? p.lines[bgEditIndex] : undefined;
  const focusRow = sync ?? (p.player.playing ? onScreen : -1);

  // 재생 중인 줄(싱크 중이면 다음에 탭할 줄)이 목록에서 보이게
  useEffect(() => {
    if (focusRow < 0) return;
    listRef.current?.querySelector<HTMLElement>(`[data-line="${focusRow}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [focusRow]);

  // 줄을 지워서 싱크 위치가 목록 밖이 되면 끝낸다
  useEffect(() => {
    if (sync !== null && sync >= p.lines.length) setSync(null);
  }, [sync, p.lines.length]);

  // ---------- 싱크 맞추기 ----------
  const setRate = (r: number) => {
    setRateState(r);
    p.player.setRate(r);
  };

  function startSync(from: number) {
    if (!p.track || p.lines.length === 0) return;
    const i = Math.max(0, Math.min(from, p.lines.length - 1));
    setSync(i);
    setSelectedId(null);
    // 앞 줄 1초 전부터 들려준다 (첫 줄이면 처음부터)
    const prev = p.lines[i - 1]?.time;
    p.player.playFrom(prev != null ? Math.max(0, prev - trimStart - 1) : 0);
  }

  function stopSync() {
    setSync(null);
    setRate(1);
  }

  const tap = () => {
    if (sync === null) return;
    const time = round2(Math.max(0, p.player.now() + trimStart));
    // 핸드폰: 눌렀다는 느낌 (지원하는 기기만, 안드로이드)
    navigator.vibrate?.(12);
    change(p.lines.map((l, k) => (k === sync ? { ...l, time } : l)));
    if (sync + 1 < p.lines.length) setSync(sync + 1);
    else stopSync();
  };

  /** 한 줄 전으로: 방금 맞춘 줄로 돌아가 그 2초 전부터 다시 듣는다. 잘못 맞춘 시간은 지워서 화면이 앞서 넘어가지 않게 한다 */
  const back = () => {
    if (sync === null) return;
    const j = Math.max(0, sync - 1);
    setSync(j);
    const t = p.lines[j]?.time;
    if (t != null) change(p.lines.map((l, k) => (k === j ? { ...l, time: null } : l)));
    p.player.playFrom(t != null ? Math.max(0, t - trimStart - 2) : 0);
  };

  /** 이 줄은 시간을 그대로 두고 다음 줄로 */
  const skip = () => {
    if (sync === null) return;
    if (sync + 1 < p.lines.length) setSync(sync + 1);
    else stopSync();
  };

  // 키보드 처리기가 늘 최신 함수를 부르도록 ref 로 둔다
  const keys = useRef({ tap, back, skip, stopSync, undo, redo });
  keys.current = { tap, back, skip, stopSync, undo, redo };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      // Ctrl+Z / Ctrl+Shift+Z (글자 칸 밖에서. 글자 칸 안에서는 브라우저의 되돌리기)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) keys.current.redo();
        else keys.current.undo();
        return;
      }
      if (sync === null || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        // 포커스가 버튼(재생 등)에 있으면 Space 를 뗄 때 그 버튼도 눌린다 → 포커스를 뺀다
        if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
        if (!e.repeat) keys.current.tap();
      } else if (e.key === 'Backspace' || e.key === 'ArrowUp') {
        e.preventDefault();
        keys.current.back();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        keys.current.skip();
      } else if (e.key === 'Escape') {
        keys.current.stopSync();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sync]);

  // 편집기를 떠나면 재생 속도를 되돌린다
  const { setRate: playerSetRate } = p.player;
  useEffect(() => () => playerSetRate(1), []);

  // ---------- 줄 순서 ----------
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  function onDragEnd(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return;
    const from = ids.current.indexOf(String(e.active.id));
    const to = ids.current.indexOf(String(e.over.id));
    if (from < 0 || to < 0) return;
    change(moveLyricText(p.lines, from, to), { ids: arrayMove(ids.current, from, to) });
  }

  // ---------- 불러오기 · 저장 ----------
  async function onLrcFile(file: File | undefined) {
    if (!file) return;
    setNotice(null);
    if (file.size > 1024 * 1024) {
      setNotice('가사 파일이 너무 커요 (1MB 까지).');
      return;
    }
    const r = parseLrc(await file.text());
    if (r.lines.length === 0) {
      setNotice('파일에서 가사를 찾지 못했어요.');
      return;
    }
    p.onImportMeta(r.title, r.artist);
    if (!r.timed) setNotice('시간 정보가 없는 파일이라 가사만 넣었어요. "싱크 맞추기"로 시간을 맞춰 주세요.');
    if (p.lines.length > 0) setPendingImport(r.lines);
    else change(r.lines);
  }

  function exportLrc() {
    const blob = new Blob([toLrc(p.lines, p.meta)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${p.meta.title.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'lyrics'}.lrc`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // 발음 자동 채우기 (일본어 줄만, 이미 써 둔 발음은 그대로). 되돌리기(Ctrl+Z)로 한 번에 취소된다
  const [pronouncing, setPronouncing] = useState(false);
  async function autoPronounce() {
    if (pronouncing) return;
    setPronouncing(true);
    setNotice(null);
    try {
      const { pronunciations, lang } = await lyricsApi.pronounce({ texts: p.lines.map((l) => l.text) });
      let filled = 0;
      const next = p.lines.map((l, i) => {
        const auto = pronunciations[i] ?? '';
        if (l.pronunciation || !auto) return l;
        filled++;
        return { ...l, pronunciation: auto };
      });
      if (filled > 0) change(next);
      setNotice(
        filled > 0
          ? `${lang ? PRONOUNCE_LANG_LABEL[lang] + '로 읽어서 ' : ''}${filled}줄의 발음을 채웠어요. ${lang === 'zh' ? '여러 소리로 읽는 글자(다음자)는' : '한자는'} 문맥에 따라 틀릴 수 있으니 확인해 주세요. (이미 쓴 발음은 그대로 뒀어요)`
          : '채울 줄이 없어요. 일본어·중국어 가사를 자동으로 만들 수 있고, 이미 쓴 발음은 건드리지 않아요.'
      );
    } catch (e) {
      setNotice(e instanceof ApiRequestError ? e.message : '발음을 만들지 못했어요.');
    } finally {
      setPronouncing(false);
    }
  }

  const shiftAll = (d: number) => change(p.lines.map((l) => (l.time === null ? l : { ...l, time: round2(Math.max(0, l.time + d)) })));
  const setLine = (i: number, patch: Partial<LyricLine>, coalesce?: string) =>
    change(
      p.lines.map((l, k) => (k === i ? { ...l, ...patch } : l)),
      { coalesce }
    );
  const insertAt = (i: number) => {
    if (p.lines.length >= MAX_LYRIC_LINES) return;
    const id = newId();
    const nextIds = [...ids.current];
    nextIds.splice(i, 0, id);
    change([...p.lines.slice(0, i), { time: null, text: '', pronunciation: '', translation: '' }, ...p.lines.slice(i)], { ids: nextIds });
    setSelectedId(id);
  };
  const removeAt = (i: number) =>
    change(
      p.lines.filter((_, k) => k !== i),
      { ids: ids.current.filter((_, k) => k !== i) }
    );

  const lineActions: LineActions = {
    setNow: (i) => setLine(i, { time: round2(Math.max(0, p.player.now() + trimStart)) }),
    nudge: (i, d) => {
      const t = p.lines[i]?.time;
      if (t != null) setLine(i, { time: round2(Math.max(0, t + d)) });
    },
    clear: (i) => setLine(i, { time: null }),
    clearFrom: (i) => change(clearLyricTimesFrom(p.lines, i)),
    bgStart: (i) => {
      const current = effectiveBackground(
        { kind: 'lyrics', background: p.projectBackground, tracks: [], lyricsLayer: { lines: p.lines } },
        i
      );
      setLine(i, { background: { ...current } });
      setBgEditId(ids.current[i] ?? null);
    },
    bgEdit: (i) => setBgEditId(ids.current[i] ?? null),
    bgClear: (i) => setLine(i, { background: null }),
    syncFrom: (i) => startSync(i),
    insertBefore: (i) => insertAt(i),
    insertAfter: (i) => insertAt(i + 1),
    play: (i) => {
      const t = p.lines[i]?.time;
      if (t != null) p.player.playFrom(Math.max(0, t - trimStart - 0.5));
    }
  };

  if (p.apiRef) {
    p.apiRef.current = {
      change,
      openBackground: (i) => {
        if (!p.lines[i]) return;
        if (p.lines[i]!.background) lineActions.bgEdit(i);
        else lineActions.bgStart(i);
      }
    };
  }

  return (
    <section
      aria-label="곡과 가사"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto border-line bg-bar lg:w-[360px] lg:flex-none lg:overflow-visible lg:border-r"
    >
      {/* 싱크 중에는 좁은 화면에서 곡 칸·도구를 숨겨 가사 목록 자리를 넓힌다 */}
      <div className={sync !== null ? 'hidden lg:block' : ''}>
        <SongSlot {...p} />
      </div>

      <div className="flex items-baseline justify-between px-5 pt-4 pb-2">
        <h2 className="text-[15px] font-semibold">가사</h2>
        <span className="text-xs text-text-2 tabular-nums">
          {p.lines.length > 0 ? `${p.lines.length}줄 · 시간 맞춤 ${synced}/${p.lines.length}` : ''}
        </span>
      </div>

      <div className={`flex-wrap gap-1.5 px-4 pb-2 ${sync !== null ? 'hidden lg:flex' : 'flex'}`}>
        <ToolButton onClick={() => setTextOpen(true)}>{p.lines.length ? '텍스트로 고치기' : '가사 붙여넣기'}</ToolButton>
        <ToolButton onClick={() => fileRef.current?.click()}>.lrc 불러오기</ToolButton>
        {p.lines.length > 0 && <ToolButton onClick={() => setShowTr(!showTr)}>{showTr ? '발음·번역 칸 숨기기' : '발음·번역 넣기'}</ToolButton>}
        {showTr && p.lines.length > 0 && <ToolButton onClick={() => void autoPronounce()}>{pronouncing ? '발음 만드는 중…' : '발음 자동 채우기'}</ToolButton>}
        {showTr && p.lines.length > 0 && <ToolButton onClick={() => setTrOpen('pronunciation')}>발음 붙여넣기</ToolButton>}
        {showTr && p.lines.length > 0 && <ToolButton onClick={() => setTrOpen('translation')}>번역 붙여넣기</ToolButton>}
        {synced > 0 && <ToolButton onClick={exportLrc}>.lrc 저장</ToolButton>}
        <span className="flex-1" />
        {/* 되돌리기·다시 하기는 한 묶음으로 (줄이 넘어가도 둘이 떨어지지 않게) */}
        <span className="flex gap-1">
        <IconToolButton label="되돌리기 (Ctrl+Z)" disabled={undoStack.current.length === 0} onClick={undo}>
          <path d="M9 14L4 9l5-5" />
          <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
        </IconToolButton>
        <IconToolButton label="다시 하기 (Ctrl+Shift+Z)" disabled={redoStack.current.length === 0} onClick={redo}>
          <path d="M15 14l5-5-5-5" />
          <path d="M20 9H10a6 6 0 0 0 0 12h3" />
        </IconToolButton>
        </span>
        <input
          ref={fileRef}
          type="file"
          accept=".lrc,.txt,text/plain"
          hidden
          onChange={(e) => (void onLrcFile(e.target.files?.[0]), (e.target.value = ''))}
        />
      </div>

      {notice && (
        <p role="status" className="mx-4 mb-2 rounded-lg bg-panel-2 px-3 py-2 text-xs text-text-2">
          {notice}
        </p>
      )}

      {p.lines.length > 0 &&
        (sync === null ? (
          <div className="mx-4 mb-2 flex flex-col gap-1.5 rounded-xl border border-line bg-panel p-3">
            <button
              type="button"
              disabled={!p.track}
              onClick={() => {
                const firstUnsynced = p.lines.findIndex((l) => l.time === null);
                startSync(firstUnsynced === -1 ? 0 : firstUnsynced);
              }}
              className="min-h-10 rounded-lg bg-accent px-3 text-sm font-semibold text-accent-ink hover:brightness-110 disabled:opacity-50"
            >
              {synced === 0 ? '싱크 맞추기 시작' : synced < p.lines.length ? '안 맞춘 줄부터 싱크 맞추기' : '처음부터 다시 맞추기'}
            </button>
            <p className="text-xs leading-relaxed text-text-3">
              {p.track
                ? '노래를 들으면서 다음 줄을 부르기 시작할 때 Space 를 눌러요. 잘못 맞춘 줄은 줄 오른쪽 ⋯ 을 눌러 시간을 고치거나 그 줄부터 다시 맞출 수 있어요.'
                : '먼저 위에서 곡을 넣어 주세요.'}
            </p>
          </div>
        ) : (
          <SyncBox
            lines={p.lines}
            index={sync}
            onScreen={onScreen}
            playing={p.player.playing}
            rate={rate}
            onRate={setRate}
            onTap={tap}
            onBack={back}
            onSkip={skip}
            onExit={stopSync}
          />
        ))}

      {bad.size > 0 && (
        <p role="alert" className="mx-4 mb-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs">
          앞 줄보다 시간이 이른 줄이 {bad.size}개 있어요 (빨간 시간). 그 줄은 화면에 나오지 않아요.
        </p>
      )}

      <div className="px-2.5 pb-2 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
        {p.lines.length === 0 ? (
          <PasteBox onApply={(lines) => change(lines)} />
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis]} onDragEnd={onDragEnd}>
            <SortableContext items={ids.current} strategy={verticalListSortingStrategy}>
              <ol ref={listRef} aria-label="가사 줄 (끌어서 순서 바꾸기 · 시간 · 가사)" className="flex flex-col gap-0.5">
                {p.lines.map((l, i) => {
                  const id = ids.current[i]!;
                  const outside = l.time !== null && !!p.track && (l.time < trimStart - 0.001 || l.time - trimStart >= videoLength);
                  return (
                    <LyricRow
                      key={id}
                      id={id}
                      index={i}
                      line={l}
                      status={i === sync ? 'next' : i === onScreen && (p.player.playing || sync !== null) ? 'screen' : null}
                      selected={id === selectedId}
                      invalid={bad.has(i)}
                      outside={outside}
                      canSync={!!p.track}
                      dragDisabled={sync !== null}
                      onToggleTools={() => {
                        const opening = id !== selectedId;
                        setSelectedId(opening ? id : null);
                        // 멈춘 상태에서 줄을 열면 미리보기를 그 줄로 (화면에서 바로 확인)
                        if (opening && !p.player.playing && l.time !== null) p.player.seek(Math.max(0, l.time - trimStart));
                      }}
                      onFocusRow={() => setSelectedId(id)}
                      onTime={(time) => setLine(i, { time })}
                      onText={(text) => setLine(i, { text }, `text-${id}`)}
                      showTranslation={showTr}
                      onTranslation={(translation) => setLine(i, { translation }, `tr-${id}`)}
                      onPronunciation={(pronunciation) => setLine(i, { pronunciation }, `pr-${id}`)}
                      onRemove={() => removeAt(i)}
                      actions={lineActions}
                    />
                  );
                })}
              </ol>
            </SortableContext>
          </DndContext>
        )}
      </div>

      {p.lines.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-line px-4 py-2.5 text-xs">
          <button
            type="button"
            disabled={p.lines.length >= MAX_LYRIC_LINES}
            onClick={() => insertAt(selectedIndex >= 0 ? selectedIndex + 1 : p.lines.length)}
            className="min-h-8 rounded-md border border-line-strong px-2 hover:bg-panel-2 disabled:opacity-50"
          >
            + 줄 추가
          </button>
          <span className="flex-1" />
          {synced > 0 && (
            <>
              <span className="text-text-3">전체 시간</span>
              <button
                type="button"
                onClick={() => shiftAll(-0.1)}
                className="min-h-8 rounded-md border border-line-strong px-2 hover:bg-panel-2"
                aria-label="모든 줄 0.1초 앞당기기"
              >
                -0.1초
              </button>
              <button
                type="button"
                onClick={() => shiftAll(0.1)}
                className="min-h-8 rounded-md border border-line-strong px-2 hover:bg-panel-2"
                aria-label="모든 줄 0.1초 늦추기"
              >
                +0.1초
              </button>
            </>
          )}
        </div>
      )}

      <TranslationDialog
        open={trOpen !== false}
        field={trOpen || 'translation'}
        lines={p.lines}
        onClose={() => setTrOpen(false)}
        onApply={(values) => {
          const field = trOpen || 'translation';
          change(p.lines.map((l, i) => ({ ...l, [field]: (values[i] ?? '').trim().slice(0, 200) })));
          setTrOpen(false);
        }}
      />
      <TextEditDialog
        open={textOpen}
        lines={p.lines}
        onClose={() => setTextOpen(false)}
        onApply={(lines) => {
          change(lines);
          setTextOpen(false);
        }}
      />
      <SectionBackgroundDialog
        line={bgEditLine?.background ? bgEditLine : null}
        number={bgEditIndex + 1}
        onChange={(patch) => {
          const cur = p.lines[bgEditIndex]?.background;
          if (cur) setLine(bgEditIndex, { background: { ...cur, ...patch } }, `bg-${bgEditId}`);
        }}
        onClear={() => {
          lineActions.bgClear(bgEditIndex);
          setBgEditId(null);
        }}
        onClose={() => setBgEditId(null)}
      />
      <ConfirmDialog
        open={pendingImport !== null}
        title="가사를 바꿀까요?"
        message="지금 가사와 맞춘 시간을 불러온 파일의 내용으로 바꿔요. 바꾼 뒤에도 되돌리기(Ctrl+Z)로 돌아올 수 있어요."
        confirmLabel="바꾸기"
        onConfirm={() => {
          if (pendingImport) change(pendingImport);
          setPendingImport(null);
        }}
        onClose={() => setPendingImport(null)}
      />
    </section>
  );
}

function ToolButton({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button type="button" onClick={onClick} className="min-h-9 rounded-lg border border-line-strong px-2.5 text-[13px] hover:bg-panel-2">
      {children}
    </button>
  );
}

function IconToolButton(props: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      className="flex size-10 items-center justify-center rounded-lg border border-line-strong text-text-2 lg:size-9 hover:bg-panel-2 hover:text-text disabled:opacity-35"
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        {props.children}
      </svg>
    </button>
  );
}

type LineActions = Record<
  'setNow' | 'clear' | 'clearFrom' | 'syncFrom' | 'insertBefore' | 'insertAfter' | 'play' | 'bgStart' | 'bgEdit' | 'bgClear',
  (i: number) => void
> & {
  nudge: (i: number, d: number) => void;
};

/** 가사 한 줄: 끌기 손잡이, 시간, 글자, ⋯(고치기 도구) */
function LyricRow(props: {
  id: string;
  index: number;
  line: LyricLine;
  /** next: 싱크 중 다음에 누를 줄, screen: 지금 미리보기에 떠 있는 줄 */
  status: 'next' | 'screen' | null;
  selected: boolean;
  invalid: boolean;
  outside: boolean;
  canSync: boolean;
  dragDisabled: boolean;
  onToggleTools: () => void;
  onFocusRow: () => void;
  onTime: (t: number | null) => void;
  onText: (text: string) => void;
  showTranslation: boolean;
  onTranslation: (text: string) => void;
  onPronunciation: (text: string) => void;
  onRemove: () => void;
  actions: LineActions;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: props.id,
    disabled: props.dragDisabled
  });
  const i = props.index;
  const n = i + 1;
  const a = props.actions;
  const hasTime = props.line.time !== null;

  return (
    <li
      ref={setNodeRef}
      data-line={i}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`rounded-lg ${isDragging ? 'relative z-10 bg-panel-2 shadow-lg' : ''} ${
        props.status === 'next'
          ? 'bg-accent/15 ring-1 ring-accent'
          : props.status === 'screen'
            ? 'bg-panel-2'
            : props.selected
              ? 'bg-panel-2 ring-1 ring-line-strong'
              : ''
      }`}
    >
      <div className="flex items-center gap-1 px-1 py-0.5">
        <button
          ref={setActivatorNodeRef}
          type="button"
          aria-label={`${n}번 줄 순서 바꾸기 (시간은 자리에 남아요)`}
          title="끌어서 순서 바꾸기 (가사 글자만 옮겨지고 시간은 자리에 남아요)"
          disabled={props.dragDisabled}
          className="flex h-10 w-10 shrink-0 cursor-grab lg:h-8 lg:w-5 touch-none items-center justify-center text-text-3 hover:text-text active:cursor-grabbing disabled:cursor-default disabled:opacity-30"
          {...attributes}
          {...listeners}
        >
          <svg width="10" height="14" viewBox="0 0 10 14" aria-hidden>
            <g fill="currentColor">
              <circle cx="2.5" cy="2.5" r="1.2" />
              <circle cx="7.5" cy="2.5" r="1.2" />
              <circle cx="2.5" cy="7" r="1.2" />
              <circle cx="7.5" cy="7" r="1.2" />
              <circle cx="2.5" cy="11.5" r="1.2" />
              <circle cx="7.5" cy="11.5" r="1.2" />
            </g>
          </svg>
        </button>
        <TimeInput
          value={props.line.time}
          invalid={props.invalid}
          outside={props.outside}
          label={`${n}번 줄 시간`}
          onCommit={props.onTime}
          onFocus={props.onFocusRow}
        />
        <input
          value={props.line.text}
          maxLength={200}
          aria-label={`${n}번 줄 가사`}
          placeholder="(간주 · 화면 비우기)"
          onFocus={props.onFocusRow}
          onChange={(e) => props.onText(e.target.value)}
          className="min-h-10 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-[13px] lg:min-h-8 outline-none placeholder:text-text-3 hover:border-line-strong focus:border-accent"
        />
        {props.line.background && (
          <button
            type="button"
            onClick={() => a.bgEdit(i)}
            aria-label={`${n}번 줄부터 바뀌는 배경 편집`}
            title={hasTime ? '이 줄부터 배경이 바뀌어요. 눌러서 편집' : '싱크를 맞춰야 이 줄에서 배경이 바뀌어요.'}
            className={`flex min-h-10 shrink-0 items-center gap-0.5 rounded px-1 text-[10px] font-semibold lg:min-h-6 ${
              hasTime ? 'bg-line-strong text-text' : 'border border-warn/50 text-warn'
            }`}
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="9" cy="9" r="1.5" />
              <path d="M21 15l-5-5L5 21" />
            </svg>
            배경
          </button>
        )}
        {props.status && (
          <span
            className={`shrink-0 rounded px-1 text-[10px] font-semibold ${props.status === 'next' ? 'bg-accent text-accent-ink' : 'bg-line-strong text-text'}`}
          >
            {props.status === 'next' ? '다음' : '화면'}
          </span>
        )}
        <button
          type="button"
          aria-label={`${n}번 줄 고치기 도구`}
          aria-expanded={props.selected}
          title="이 줄 고치기 (시간 조절 · 다시 맞추기 · 줄 추가)"
          onClick={props.onToggleTools}
          className={`flex size-10 shrink-0 items-center justify-center rounded-md hover:bg-panel-2 hover:text-text lg:size-8 ${props.selected ? 'text-text' : 'text-text-3'}`}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
            <circle cx="5" cy="12" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="19" cy="12" r="2" />
          </svg>
        </button>
      </div>
      {props.showTranslation && (
        <div className="flex flex-col gap-0.5 pr-10 pb-1 pl-[6.4rem]">
          <input
            value={props.line.pronunciation}
            maxLength={200}
            aria-label={`${n}번 줄 발음`}
            placeholder="발음 (예: 마지메니, 없으면 비워 두기)"
            onFocus={props.onFocusRow}
            onChange={(e) => props.onPronunciation(e.target.value)}
            className="min-h-9 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-xs text-pron outline-none placeholder:text-text-3 hover:border-line-strong focus:border-accent lg:min-h-7"
          />
          <input
            value={props.line.translation}
            maxLength={200}
            aria-label={`${n}번 줄 번역`}
            placeholder="번역 (없으면 비워 두기)"
            onFocus={props.onFocusRow}
            onChange={(e) => props.onTranslation(e.target.value)}
            className="min-h-9 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-xs text-text-2 outline-none placeholder:text-text-3 hover:border-line-strong focus:border-accent lg:min-h-7"
          />
        </div>
      )}

      {props.selected && (
        <div className="flex flex-col gap-1.5 px-2 pt-0.5 pb-2" role="group" aria-label={`${n}번 줄 고치기`}>
          <div className="flex flex-wrap gap-1">
            <RowButton onClick={() => a.setNow(i)} disabled={!props.canSync} primary title="지금 재생 위치를 이 줄의 시간으로 (멈춘 위치도 돼요)">
              지금 위치로
            </RowButton>
            <RowButton onClick={() => a.play(i)} disabled={!hasTime} title="이 줄 0.5초 전부터 들어 보기">
              ▶ 들어 보기
            </RowButton>
            <RowButton onClick={() => a.syncFrom(i)} disabled={!props.canSync} title="이 줄부터 탭으로 다시 맞추기">
              여기부터 다시 맞추기
            </RowButton>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-0.5 text-[11px] text-text-3">시간</span>
            {[-0.5, -0.1, 0.1, 0.5].map((d) => (
              <RowButton key={d} onClick={() => a.nudge(i, d)} disabled={!hasTime} title={`${Math.abs(d)}초 ${d > 0 ? '늦게' : '일찍'}`}>
                {d > 0 ? `+${d}` : d}
              </RowButton>
            ))}
            <RowButton onClick={() => a.clear(i)} disabled={!hasTime} title="이 줄 시간만 지우기">
              지우기
            </RowButton>
            <RowButton onClick={() => a.clearFrom(i)} title="이 줄부터 끝까지 시간 지우기">
              여기부터 모두 지우기
            </RowButton>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <RowButton onClick={() => a.insertBefore(i)}>↑ 위에 줄 추가</RowButton>
            <RowButton onClick={() => a.insertAfter(i)}>↓ 아래에 줄 추가</RowButton>
            <RowButton onClick={props.onRemove} danger>
              줄 지우기
            </RowButton>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {props.line.background ? (
              <>
                <RowButton onClick={() => a.bgEdit(i)} title="이 줄부터 바뀌는 배경 고치기">
                  배경 편집
                </RowButton>
                <RowButton onClick={() => a.bgClear(i)} title="이 줄에서 배경이 바뀌지 않게 하기">
                  배경 바꾸기 해제
                </RowButton>
              </>
            ) : (
              <RowButton onClick={() => a.bgStart(i)} title="이 줄부터 다른 배경(이미지·영상)을 써요">
                이 줄부터 배경 바꾸기
              </RowButton>
            )}
            {props.line.background && !hasTime && <span className="text-[11px] text-warn">싱크를 맞춰야 이 줄에서 배경이 바뀌어요.</span>}
          </div>
        </div>
      )}
    </li>
  );
}

function RowButton(props: { onClick: () => void; children: ReactNode; disabled?: boolean; primary?: boolean; danger?: boolean; title?: string }) {
  return (
    <button
      type="button"
      title={props.title}
      disabled={props.disabled}
      onClick={props.onClick}
      className={`min-h-10 rounded-md px-2 text-xs tabular-nums disabled:opacity-40 lg:min-h-8 ${
        props.primary
          ? 'bg-accent font-semibold text-accent-ink hover:brightness-110'
          : props.danger
            ? 'border border-danger-line text-danger hover:bg-danger-soft'
            : 'border border-line-strong hover:bg-panel-2'
      }`}
    >
      {props.children}
    </button>
  );
}

/** 시간 칸: 입력하는 동안은 글자 그대로, 칸을 벗어나면 해석. 비우면 "시간 없음" */
function TimeInput(props: {
  value: number | null;
  invalid: boolean;
  outside: boolean;
  label: string;
  onCommit: (t: number | null) => void;
  onFocus: () => void;
}) {
  const shown = props.value === null ? '' : formatLyricTime(props.value);
  const [text, setText] = useState(shown);
  const [error, setError] = useState(false);
  useEffect(() => setText(shown), [shown]);

  function commit() {
    if (text.trim() === '') {
      setError(false);
      if (props.value !== null) props.onCommit(null);
      return;
    }
    const t = parseTimeInput(text);
    if (t === null) return setError(true);
    setError(false);
    if (props.value === null || Math.abs(t - props.value) > 0.001) props.onCommit(round2(t));
    else setText(shown);
  }

  return (
    <input
      value={text}
      inputMode="decimal"
      placeholder="--:--"
      aria-label={props.label}
      aria-invalid={error || props.invalid ? true : undefined}
      title={props.outside ? '영상 구간 밖이라 화면에 나오지 않아요' : '고치려면 입력 (예: 1:02.50), 비우면 시간 없음'}
      onFocus={props.onFocus}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
      className={`min-h-10 w-[4.6rem] shrink-0 rounded-md border lg:min-h-8 bg-ink px-1.5 text-xs tabular-nums outline-none focus:border-accent ${
        error || props.invalid ? 'border-warn text-warn' : props.outside ? 'border-line text-text-3 line-through' : 'border-line text-text-2'
      }`}
    />
  );
}

/**
 * 싱크 맞추기. 위 칸 = 지금 미리보기에 떠 있는 줄 (미리보기와 같은 계산),
 * 아래 칸 = 다음에 누를 줄. "아래 줄을 부르기 시작할 때" 누른다.
 */
function SyncBox(props: {
  lines: LyricLine[];
  index: number;
  onScreen: number;
  playing: boolean;
  rate: number;
  onRate: (r: number) => void;
  onTap: () => void;
  onBack: () => void;
  onSkip: () => void;
  onExit: () => void;
}) {
  const next = props.lines[props.index];
  const current = props.onScreen >= 0 ? props.lines[props.onScreen] : undefined;
  return (
    <div
      className="sticky top-0 z-10 mx-4 mb-2 flex flex-col gap-2 rounded-xl border border-accent/60 bg-warn-soft p-3 lg:static"
      role="group"
      aria-label="싱크 맞추기"
    >
      <div className="flex items-center justify-between gap-2 text-xs text-text-2">
        <span>
          싱크 맞추는 중 · {props.index + 1}/{props.lines.length}
          {!props.playing && <span className="ml-1.5 text-warn">일시정지됨</span>}
        </span>
        <span className="flex gap-0.5" role="radiogroup" aria-label="재생 속도">
          {[0.5, 0.75, 1].map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={props.rate === r}
              onClick={() => props.onRate(r)}
              className={`min-h-7 rounded px-1.5 tabular-nums ${props.rate === r ? 'bg-warn-soft text-text' : 'text-text-3 hover:text-text'}`}
            >
              {r}x
            </button>
          ))}
        </span>
      </div>
      <div className="rounded-lg bg-panel-2 px-2.5 py-2">
        <p className="text-[11px] text-text-3">지금 화면 (미리보기와 같음)</p>
        <p className="truncate text-[13px] text-text-2">{current ? current.text || '(간주)' : '(첫 줄 전)'}</p>
      </div>
      <div className="rounded-lg border border-accent/50 px-2.5 py-2">
        <p className="text-[11px] text-accent">이 줄을 부르기 시작할 때 누르세요</p>
        <p className="text-[15px] leading-snug font-semibold break-keep">{next?.text || '(간주 · 화면 비우기)'}</p>
      </div>
      {/* 누르는 순간을 기록하려고 클릭(손을 뗄 때)이 아니라 pointerdown 을 쓴다. 키보드는 Space·Enter (패널 밖에서도) */}
      <button
        type="button"
        onPointerDown={(e) => {
          if (e.button === 0) props.onTap();
        }}
        onKeyDown={(e) => e.preventDefault()}
        className="min-h-14 touch-manipulation rounded-xl bg-accent text-base font-bold text-accent-ink active:brightness-90"
      >
        지금! <span className="text-sm font-medium opacity-80">(Space)</span>
      </button>
      <div className="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          onClick={props.onBack}
          className="min-h-9 rounded-lg border border-line-strong text-[13px] hover:bg-panel-2"
          title="Backspace · 한 줄 전으로 가서 다시 들어요 (그 줄 시간은 지워져요)"
        >
          ← 한 줄 전
        </button>
        <button
          type="button"
          onClick={props.onSkip}
          className="min-h-9 rounded-lg border border-line-strong text-[13px] hover:bg-panel-2"
          title="↓ 키 · 이 줄 시간은 그대로 두고 다음 줄로"
        >
          건너뛰기
        </button>
        <button
          type="button"
          onClick={props.onExit}
          className="min-h-9 rounded-lg border border-line-strong text-[13px] hover:bg-panel-2"
          title="Esc"
        >
          끝내기
        </button>
      </div>
    </div>
  );
}

/** 가사가 없을 때: 바로 붙여넣는 칸 */
function PasteBox({ onApply }: { onApply: (lines: LyricLine[]) => void }) {
  const id = useId();
  const [text, setText] = useState('');
  const [keepBlank, setKeepBlank] = useState(false);
  const lines = parsePlainLyrics(text, { keepBlank });
  return (
    <div className="flex flex-col gap-2 px-1.5 pt-1">
      <label htmlFor={id} className="text-sm text-text-2">
        가사를 붙여넣으면 한 줄씩 나눠요. 직접 갖고 있는 가사만 넣어 주세요.
      </label>
      <textarea
        id={id}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={10}
        placeholder={'첫 번째 줄\n두 번째 줄\n…'}
        className="min-h-48 resize-y rounded-lg border border-line-strong bg-ink p-3 text-sm leading-relaxed outline-none focus:border-accent"
      />
      <label className="flex items-center gap-2 text-xs text-text-2">
        <input type="checkbox" checked={keepBlank} onChange={(e) => setKeepBlank(e.target.checked)} className="size-4 accent-accent" />빈 줄을
        간주(화면 비우기) 줄로 남기기
      </label>
      <button
        type="button"
        disabled={lines.length === 0}
        onClick={() => onApply(lines)}
        className="min-h-10 rounded-lg bg-accent text-sm font-semibold text-accent-ink hover:brightness-110 disabled:opacity-50"
      >
        {lines.length > 0 ? `${lines.length}줄 넣기` : '가사 넣기'}
      </button>
    </div>
  );
}

/** 전체 가사를 텍스트로 고치기. 글자가 같은 줄은 맞춘 시간을 그대로 둔다 */
function TextEditDialog(props: { open: boolean; lines: LyricLine[]; onClose: () => void; onApply: (lines: LyricLine[]) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [text, setText] = useState('');
  const [keepBlank, setKeepBlank] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (props.open && !d.open) {
      setText(props.lines.map((l) => l.text).join('\n'));
      setKeepBlank(props.lines.some((l) => l.text === ''));
      d.showModal();
    }
    if (!props.open && d.open) d.close();
  }, [props.open]);

  const next = parsePlainLyrics(text, { keepBlank });
  const relinked = relinkLyricTimes(
    props.lines,
    next.map((l) => l.text)
  );
  const kept = relinked.filter((l) => l.time !== null).length;
  const had = props.lines.filter((l) => l.time !== null).length;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={props.onClose}
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
      className="m-auto w-[min(40rem,calc(100vw-2rem))] rounded-2xl border border-line bg-panel p-0 text-text backdrop:bg-black/60"
    >
      {props.open && (
        <div className="flex max-h-[85vh] flex-col gap-3 p-6">
          <h2 id={titleId} className="text-lg font-semibold">
            가사 텍스트로 고치기
          </h2>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="가사 전체"
            className="min-h-72 flex-1 resize-y rounded-lg border border-line-strong bg-ink p-3 text-sm leading-relaxed outline-none focus:border-accent"
          />
          <label className="flex items-center gap-2 text-sm text-text-2">
            <input type="checkbox" checked={keepBlank} onChange={(e) => setKeepBlank(e.target.checked)} className="size-4 accent-accent" />빈 줄을
            간주(화면 비우기) 줄로 남기기
          </label>
          {had > 0 && (
            <p className="text-xs text-text-3">
              글자가 그대로인 줄은 맞춘 시간이 남아요 ({had}줄 중 {kept}줄). 새로 생기거나 고친 줄은 다시 싱크를 맞춰 주세요.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={props.onClose}
              className="min-h-11 rounded-lg border border-line-strong px-4 text-sm font-semibold hover:bg-panel-2"
            >
              취소
            </button>
            <button
              type="button"
              onClick={() => props.onApply(relinked)}
              className="min-h-11 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-110"
            >
              {next.length}줄로 바꾸기
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

/** 가사 영상의 곡 칸: 비어 있으면 올리기·고르기, 있으면 곡 정보 */
function SongSlot(p: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const uploading = p.uploads.some((u) => u.status !== 'done' && u.status !== 'error');

  if (p.track) {
    return (
      <div className="mx-4 mt-4 flex items-center gap-3 rounded-xl border border-line bg-panel p-3">
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#FF8A5C"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
          className="shrink-0"
        >
          <path d="M9 18V5l12-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="18" cy="16" r="3" />
        </svg>
        <button type="button" onClick={p.onSelectTrack} className="flex min-w-0 flex-1 flex-col text-left" title="곡 설정 (구간·볼륨) 열기">
          <span className="truncate text-[13px] font-medium">{p.track.displayTitle}</span>
          <span className="truncate text-xs text-text-3 tabular-nums">
            {p.track.displayArtist || '—'} · {formatTime(playedDuration(p.track))}
          </span>
        </button>
        <button type="button" onClick={p.onSelectTrack} className="min-h-10 min-w-10 rounded-lg px-2 lg:min-h-9 text-[13px] text-text-2 hover:bg-panel-2 hover:text-text">
          곡 설정
        </button>
        <button type="button" onClick={p.onRemoveTrack} className="min-h-10 min-w-10 rounded-lg px-2 lg:min-h-9 text-[13px] text-text-2 hover:bg-panel-2 hover:text-text">
          빼기
        </button>
      </div>
    );
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    p.onFiles([...e.dataTransfer.files].slice(0, 1));
  };

  return (
    <div className="mx-4 mt-4 flex flex-col gap-2">
      <button
        type="button"
        disabled={uploading}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={`flex items-center gap-3 rounded-xl border-[1.5px] border-dashed p-4 text-left text-text-2 transition disabled:opacity-60 ${
          dragOver ? 'border-accent bg-accent/10' : 'border-line-strong bg-panel hover:border-text-3'
        }`}
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#FF8A5C"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M12 16V4M7 9l5-5 5 5M4 20h16" />
        </svg>
        <span className="flex flex-col gap-0.5">
          <span className="text-[13px] font-medium">곡 한 개를 끌어다 놓거나 클릭</span>
          <span className="text-xs text-text-3">MP3 · WAV · 최대 100MB</span>
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={AUDIO_ACCEPT_ATTR}
        hidden
        onChange={(e) => {
          p.onFiles([...(e.target.files ?? [])].slice(0, 1));
          e.target.value = '';
        }}
      />
      <button type="button" onClick={p.onOpenLibrary} className="min-h-10 rounded-lg border border-line-strong text-sm hover:bg-panel-2">
        내 음악에서 고르기
      </button>
      <button type="button" onClick={p.onImportUrl} className="min-h-9 self-start rounded-lg px-1 text-[13px] text-accent hover:underline">
        링크로 가져오기
      </button>
      {p.uploads.map((u) => (
        <div key={u.id} className="rounded-lg bg-panel-2 px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{u.name}</span>
            <span className={u.status === 'error' ? 'text-warn' : 'text-text-2'}>
              {u.status === 'uploading'
                ? `${Math.round(u.progress * 100)}%`
                : u.status === 'error'
                  ? '실패'
                  : u.status === 'done'
                    ? '완료'
                    : '확인 중…'}
            </span>
            {u.status === 'error' && (
              <button
                type="button"
                aria-label={`${u.name} 오류 닫기`}
                onClick={() => p.onDismissUpload(u.id)}
                className="px-1 text-text-2 hover:text-text"
              >
                ✕
              </button>
            )}
          </div>
          {u.error && <p className="mt-1 text-warn">{u.error}</p>}
        </div>
      ))}
    </div>
  );
}

/** 발음 또는 번역을 한 줄씩 붙여넣기: n번째 줄이 n번째 가사의 것 (빈 줄 = 없음) */
function TranslationDialog(props: {
  open: boolean;
  field: 'pronunciation' | 'translation';
  lines: LyricLine[];
  onClose: () => void;
  onApply: (values: string[]) => void;
}) {
  const label = props.field === 'pronunciation' ? '발음' : '번역';
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [text, setText] = useState('');
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (props.open && !d.open) {
      setText(props.lines.map((l) => l[props.field]).join('\n'));
      d.showModal();
    }
    if (!props.open && d.open) d.close();
  }, [props.open]);
  const rows = text.replace(/\r\n?/g, '\n').split('\n');
  const filled = rows.slice(0, props.lines.length).filter((r) => r.trim()).length;
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={props.onClose}
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
      className="m-auto w-[min(48rem,calc(100vw-2rem))] rounded-2xl border border-line bg-panel p-0 text-text backdrop:bg-black/60"
    >
      {props.open && (
        <div className="flex max-h-[85vh] flex-col gap-3 p-6">
          <h2 id={titleId} className="text-lg font-semibold">
            {label} 붙여넣기
          </h2>
          <p className="text-sm text-text-2">한 줄에 하나씩, 가사 줄 순서대로 넣어 주세요. {label}이 없는 줄은 빈 줄로 두면 돼요.</p>
          <div className="grid min-h-72 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3 overflow-hidden">
            <ol aria-label="가사 원문" className="overflow-y-auto rounded-lg bg-panel-2 p-3 text-sm leading-[1.625rem] text-text-3">
              {props.lines.map((l, i) => (
                <li key={i} className="truncate">
                  {l.text || '(간주)'}
                </li>
              ))}
            </ol>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label={`${label} (한 줄에 하나씩)`}
              wrap="off"
              className="resize-none rounded-lg border border-line-strong bg-ink p-3 text-sm leading-[1.625rem] outline-none focus:border-accent"
            />
          </div>
          <p className="text-xs text-text-3">
            {props.lines.length}줄 중 {filled}줄에 {label}이 들어가요
            {rows.length > props.lines.length ? ` (넘치는 ${rows.length - props.lines.length}줄은 버려요)` : ''}.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={props.onClose}
              className="min-h-11 rounded-lg border border-line-strong px-4 text-sm font-semibold hover:bg-panel-2"
            >
              취소
            </button>
            <button
              type="button"
              onClick={() => props.onApply(rows)}
              className="min-h-11 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-110"
            >
              {label} 넣기
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
