import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type Dispatch } from 'react';
import { Link, useParams } from 'react-router';
import {
  RENDER_STATUS_LABEL,
  isActiveRender,
  effectiveBackground,
  maxTracksFor,
  toProjectTrackDoc,
  type RenderJobDto,
  type LyricLine,
  type ProjectDetail,
  type ProjectDoc,
  type ProjectSettings,
  type ProjectTrackDoc
} from '@outpaly/shared';
import { computeStarts, frameCurrentAt } from '@outpaly/editor-core';
import { Logo } from '../../components/Logo.tsx';
import { ApiRequestError, projectsApi } from '../../services/api.ts';
import { ProjectCanvas } from '../render/ProjectCanvas.tsx';
import { DesignPanel } from './DesignPanel.tsx';
import { editorReducer, initEditor, saveStatus, titleError, type EditorAction, type EditorState } from './editor-state.ts';
import { LibraryDialog } from './LibraryDialog.tsx';
import { PromptDialog } from '../../components/Dialog.tsx';
import { tracksApi } from '../../services/tracks-api.ts';
import { LyricsPanel, type LyricsPanelApi } from './LyricsPanel.tsx';
import { Timeline } from './Timeline.tsx';
import { useMediaQuery } from './useMediaQuery.ts';
import { LayoutOverlay } from './LayoutOverlay.tsx';
import { VideoBackground } from './VideoBackground.tsx';
import { VisualizerOverlay } from './VisualizerOverlay.tsx';
import { useActualSizePref, useDevicePixelRatio, usePreviewZoom } from './usePreviewScale.ts';
import type { FrameLayout } from '@outpaly/render-core';
import { PlaylistPanel } from './PlaylistPanel.tsx';
import { TrackSettingsPanel } from './TrackSettingsPanel.tsx';
import { Transport } from './Transport.tsx';
import { useAutosave } from './useAutosave.ts';
import { usePlaylistPlayer } from './usePlaylistPlayer.ts';
import { useProjectTracks } from './useProjectTracks.ts';
import { useUploadConsent } from '../auth/UploadConsent.tsx';
import { useUploads } from './useUploads.ts';
import { useProjectRender } from './useProjectRender.ts';

type Load = { kind: 'loading' } | { kind: 'ready'; project: ProjectDetail } | { kind: 'notFound' } | { kind: 'error'; message: string };

export function EditorPage() {
  const { id = '' } = useParams();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });

  useEffect(() => {
    const ctrl = new AbortController();
    setLoad({ kind: 'loading' });
    projectsApi
      .get(id, ctrl.signal)
      .then(({ project }) => setLoad({ kind: 'ready', project }))
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        if (e instanceof ApiRequestError && e.status === 404) setLoad({ kind: 'notFound' });
        else setLoad({ kind: 'error', message: e instanceof ApiRequestError ? e.message : '프로젝트를 불러오지 못했어요.' });
      });
    return () => ctrl.abort();
  }, [id]);

  if (load.kind === 'ready') return <Editor key={load.project.id} project={load.project} />;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 px-4 text-center">
      {load.kind === 'loading' && (
        <p role="status" className="text-text-3">
          프로젝트를 불러오는 중…
        </p>
      )}
      {load.kind === 'notFound' && (
        <>
          <h1 className="font-display text-2xl font-bold">프로젝트를 찾을 수 없어요</h1>
          <p className="text-text-2">삭제됐거나 접근 권한이 없는 프로젝트예요.</p>
        </>
      )}
      {load.kind === 'error' && (
        <p role="alert" className="text-warn">
          {load.message}
        </p>
      )}
      {load.kind !== 'loading' && (
        <Link to="/projects" className="text-accent hover:underline">
          내 프로젝트로 가기
        </Link>
      )}
    </main>
  );
}

// 곡이 없을 때 트랙리스트 배치를 볼 수 있도록 보여 주는 예시 (저장되지 않음)
const PLACEHOLDER_TRACKS: ProjectTrackDoc[] = [214, 187, 242, 201, 228].map((d, i) => ({
  id: `placeholder-${i}`,
  trackId: '',
  displayTitle: `예시 곡 ${i + 1}`,
  displayArtist: '',
  sourceDuration: d,
  trimStart: 0,
  trimEnd: null,
  gain: 0,
  gapAfter: 0,
  background: null
}));

// 가사를 넣기 전에 가사 칸의 모양을 볼 수 있도록 보여 주는 예시 (저장되지 않음)
const PLACEHOLDER_LYRICS: LyricLine[] = ['가사를 넣으면', '이렇게 한 줄씩', '노래에 맞춰 바뀌어요'].map((text) => ({ time: null, text, pronunciation: '', translation: '' }));

function Editor({ project }: { project: ProjectDetail }) {
  const [state, dispatch] = useReducer(editorReducer, project, initEditor);
  useAutosave(state, dispatch);
  const renderState = useProjectRender(project.id);
  const update = useCallback((recipe: (s: ProjectSettings) => ProjectSettings) => dispatch({ type: 'updateSettings', recipe }), []);
  const lyricsMode = state.settings.kind === 'lyrics';
  const maxTracks = maxTracksFor(state.settings.kind);

  // ---- 곡 ----
  const pts = useProjectTracks(project.id, project.tracks);
  const docs = useMemo(() => pts.tracks.map(toProjectTrackDoc), [pts.tracks]);
  const { add } = pts;
  const room = maxTracks - pts.tracks.length;
  const uploads = useUploads(useCallback((uploaded) => add(uploaded.slice(0, Math.max(0, room)).map((t) => t.id)), [add, room]));
  const player = usePlaylistPlayer(pts.tracks, lyricsMode ? 0 : state.settings.songTransition.audio, state.settings.visualizerLayer.visible);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<'design' | 'track'>('design');
  // 좁은 화면(핸드폰): 미리보기를 위에 고정하고, 아래에는 고른 패널 하나만 보여 준다 (아래 탭 바로 바꾼다)
  const [mobileView, setMobileView] = useState<'tracks' | 'design' | 'track'>('tracks');
  // 좁은 화면에서 미리보기를 크게 (패널을 가리고 미리보기만, 위치를 손가락으로 다듬을 때)
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const landscape = useMediaQuery('(orientation: landscape)');
  const [timelineOpen, setTimelineOpenState] = useState(() => {
    try {
      return localStorage.getItem('outpaly.mobileTimeline') === '1';
    } catch {
      return false;
    }
  });
  const setTimelineOpen = (open: boolean) => {
    setTimelineOpenState(open);
    try {
      localStorage.setItem('outpaly.mobileTimeline', open ? '1' : '0');
    } catch {
      // 저장하지 못해도 이번 화면에서는 동작한다
    }
  };
  const openTab = (t: 'design' | 'track') => {
    setTab(t);
    setMobileView(t);
  };
  const [libraryOpen, setLibraryOpen] = useState(false);
  // 링크로 가져오기 (서버가 내려받는 동안 창을 열어 두고 기다린다)
  const [importOpen, setImportOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const { ensureUploadConsent } = useUploadConsent();
  async function importFromUrl(url: string) {
    setImportError(null);
    if (!(await ensureUploadConsent())) return;
    setImportBusy(true);
    try {
      const { track } = await tracksApi.importUrl({ url });
      // 내 음악에는 들어갔으니, 프로젝트에 자리가 없으면 알리고 끝
      if (room <= 0) setImportError('내 음악에 넣었어요. 이 프로젝트에는 더 넣을 자리가 없어요.');
      else {
        await pts.add([track.id]);
        setImportOpen(false);
      }
    } catch (e) {
      setImportError(e instanceof ApiRequestError ? e.message : '가져오지 못했어요.');
    } finally {
      setImportBusy(false);
    }
  }
  const [layout, setLayout] = useState<FrameLayout | null>(null);
  const [actualSize, setActualSize] = useActualSizePref();
  const dpr = useDevicePixelRatio();
  const { ref: frameRef, pct: zoomPct } = usePreviewZoom(state.settings.output.width, dpr);

  // 가사 영상은 곡이 하나뿐이라 늘 그 곡이 선택돼 있다
  const effectiveSelectedId = lyricsMode ? (pts.tracks[0]?.id ?? null) : selectedId;
  const selectedIndex = pts.tracks.findIndex((t) => t.id === effectiveSelectedId);
  const selected = selectedIndex >= 0 ? pts.tracks[selectedIndex] : undefined;
  const starts = useMemo(() => computeStarts(docs), [docs]);

  function selectTrack(id: string) {
    setSelectedId(id);
    openTab('track');
    const i = pts.tracks.findIndex((t) => t.id === id);
    if (i >= 0) player.seek(starts[i] ?? 0);
  }

  // 가사 영상: 곡을 넣으면 곡 제목·아티스트를 화면 곡 정보에 채운다 (비어 있을 때만)
  const firstTrack = docs[0];
  useEffect(() => {
    if (!lyricsMode || !firstTrack) return;
    update((s) =>
      s.titleLayer.text || s.titleLayer.subtitle
        ? s
        : { ...s, titleLayer: { ...s.titleLayer, text: firstTrack.displayTitle.slice(0, 120), subtitle: firstTrack.displayArtist } }
    );
  }, [lyricsMode, firstTrack?.id]);

  // 타임라인에서 가사를 고칠 때 가사 패널의 되돌리기 기록을 같이 쓴다
  const lyricsApi = useRef<LyricsPanelApi | null>(null);
  const setLyricLines = useCallback((lines: LyricLine[]) => update((s) => ({ ...s, lyricsLayer: { ...s.lyricsLayer, lines } })), [update]);

  // ---- 미리보기 ----
  const usingPlaceholder = !lyricsMode && docs.length === 0;
  const placeholderLyrics = lyricsMode && state.settings.lyricsLayer.lines.length === 0;
  const previewDoc = useMemo<ProjectDoc>(
    () => ({
      ...state.settings,
      lyricsLayer: placeholderLyrics ? { ...state.settings.lyricsLayer, lines: PLACEHOLDER_LYRICS } : state.settings.lyricsLayer,
      title: state.title,
      tracks: usingPlaceholder ? PLACEHOLDER_TRACKS : docs
    }),
    [state.settings, state.title, usingPlaceholder, placeholderLyrics, docs]
  );
  const anySynced = state.settings.lyricsLayer.lines.some((l) => l.time !== null);
  // 플레이리스트: 재생 위치의 곡을 강조, 재생 전에는 고른 곡.
  // 가사 영상: 재생 위치의 가사 줄 (영상과 같은 계산). 아직 시간을 하나도 안 맞췄으면 모양을 볼 수 있게 첫 줄
  const highlight = lyricsMode
    ? placeholderLyrics
      ? 1
      : anySynced && docs.length > 0
        ? frameCurrentAt(previewDoc, player.time)
        : 0
    : usingPlaceholder
      ? 1
      : player.index >= 0
        ? player.index
        : selectedIndex;
  // 타임라인: 넓은 화면은 재생 막대 아래 고정, 좁은 화면(핸드폰)은 곡·가사 탭 위에 접었다 펴는 칸으로 (고정하면 패널 자리가 없어진다)
  const timeline = (
    <Timeline
      doc={previewDoc}
      lyricsMode={lyricsMode}
      lines={state.settings.lyricsLayer.lines}
      tracks={docs}
      time={player.time}
      playing={player.playing}
      index={player.index}
      onSeek={player.seek}
      onSelectTrack={selectTrack}
      apiRef={lyricsApi}
    />
  );
  // 지금 화면의 배경이 영상이면 캔버스 바탕을 비워 아래 <video> 가 보이게
  const hasVideoBg = !!effectiveBackground(previewDoc, highlight).videoAssetId;

  return (
    // 넓은 화면: 편집기를 창 높이에 고정하고 양쪽 패널만 각자 스크롤.
    // 좁은 화면: 위에 미리보기 고정, 그 아래 고른 패널 하나만 스크롤, 맨 아래 탭 바 (엄지가 닿는 자리)
    <div className="flex h-dvh flex-col overflow-hidden lg:h-screen">
      <TopBar state={state} dispatch={dispatch} tracksBusy={pts.busy} trackCount={pts.tracks.length} render={renderState.render} />
      {state.conflict && <ConflictBanner state={state} dispatch={dispatch} />}
      {renderState.notice && <RenderNotice job={renderState.notice} onClose={renderState.dismissNotice} />}
      {pts.error && (
        <div role="alert" className="flex items-center gap-3 border-b border-warn/40 bg-warn/10 px-5 py-2.5 text-sm">
          <p className="flex-1">{pts.error}</p>
          <button type="button" onClick={pts.clearError} className="min-h-9 rounded-lg border border-line-strong px-3 hover:bg-panel-2">
            닫기
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col phone-land:flex-row lg:flex-row lg:items-stretch">
        {/* 넓은 화면에서는 이 감싸개가 없는 것처럼(contents) 동작한다 */}
        <div className={`${mobileView === 'tracks' && !previewExpanded ? 'flex' : 'hidden'} min-h-0 flex-1 flex-col lg:contents`}>
        {!isDesktop && docs.length > 0 && timelineOpen && <div className="flex-none border-b border-line px-3 pt-1 pb-2">{timeline}</div>}
        {lyricsMode ? (
          <LyricsPanel
            apiRef={lyricsApi}
            track={docs[0]}
            lines={state.settings.lyricsLayer.lines}
            projectBackground={state.settings.background}
            onChange={setLyricLines}
            player={player}
            meta={{ title: state.settings.titleLayer.text || state.title, artist: state.settings.titleLayer.subtitle }}
            onImportMeta={(title, artist) =>
              update((s) =>
                s.titleLayer.text || s.titleLayer.subtitle || (!title && !artist)
                  ? s
                  : { ...s, titleLayer: { ...s.titleLayer, text: (title ?? '').slice(0, 120), subtitle: artist ?? '' } }
              )
            }
            uploads={uploads.items}
            onFiles={uploads.start}
            onDismissUpload={uploads.dismiss}
            onOpenLibrary={() => setLibraryOpen(true)}
          onImportUrl={() => setImportOpen(true)}
            onSelectTrack={() => openTab('track')}
            onRemoveTrack={() => docs[0] && pts.remove(docs[0].id)}
          />
        ) : (
        <PlaylistPanel
          tracks={docs}
          selectedId={selectedId}
          playingIndex={player.playing ? player.index : -1}
          uploads={uploads.items}
          onSelect={selectTrack}
          onReorder={pts.reorder}
          onFiles={uploads.start}
          onDismissUpload={uploads.dismiss}
          onOpenLibrary={() => setLibraryOpen(true)}
          onImportUrl={() => setImportOpen(true)}
        />
        )}
        </div>

        {/* 미리보기 칸: 넓은 화면에서는 남은 공간에 "미리보기 + 안내 + 재생 막대" 묶음을 통째로 맞춘다.
            묶음 너비 = min(칸 너비, (칸 높이 - 아래 줄들 높이) × 화면 비율) → 창이 낮아도 재생 막대까지 보이고, 사이가 벌어지지 않는다 */}
        <section
          aria-label="미리보기"
          className={`order-first flex min-w-0 items-center justify-center border-b border-line p-3 ${previewExpanded ? 'phone-land:w-full phone-land:items-center' : 'phone-land:w-1/2 phone-land:items-start'} phone-land:flex-none phone-land:overflow-y-auto phone-land:border-r phone-land:border-b-0 lg:order-none lg:min-h-0 lg:flex-[999_1_560px] lg:border-b-0 lg:p-6 lg:[container-type:size] ${previewExpanded ? 'min-h-0 flex-1' : 'flex-none'}`}
        >
          <div
            // 좁은 화면: 미리보기 높이를 화면의 1/3 정도로 (세로 영상도 패널 자리를 남기게), 크게 보기면 거의 전체
            className={`flex flex-col gap-2 ${previewExpanded ? 'phone-land:w-[min(100%,calc((100dvh-11.5rem)*var(--ar)))]' : 'phone-land:w-[min(100%,calc((100dvh-12rem)*var(--ar)))]'} lg:gap-3 ${previewExpanded ? 'w-[min(100%,calc((100dvh-15rem)*var(--ar)))]' : 'w-[min(100%,calc(34dvh*var(--ar)))]'} ${actualSize ? 'lg:w-[100cqw]' : docs.length > 0 ? 'lg:w-[min(100cqw,calc((100cqh-16rem)*var(--ar)))]' : 'lg:w-[min(100cqw,calc((100cqh-7.5rem)*var(--ar)))]'}`}
            style={{ '--ar': state.settings.output.width / state.settings.output.height } as CSSProperties}
          >
            {/* 실제 크기: 영상 1픽셀 = 모니터 1픽셀 (Windows 화면 배율도 반영). 넘치면 이 칸 안에서 스크롤 */}
            <div className={actualSize ? 'max-h-[65vh] overflow-auto rounded-[10px] lg:max-h-[calc(100cqh-7.5rem)]' : ''}>
              <div
                ref={frameRef}
                className="relative"
                style={actualSize ? { width: state.settings.output.width / dpr } : undefined}
              >
                {/* 배경 영상: 캔버스 아래에 깔리고, 캔버스는 그 자리를 투명하게 둔다 */}
                <VideoBackground doc={previewDoc} current={highlight} time={player.time} playing={player.playing} />
                <ProjectCanvas
                  liveVideo
                  doc={previewDoc}
                  current={highlight}
                  className={`relative block w-full rounded-[10px] shadow-[0_0_0_1px_var(--color-line)] ${hasVideoBg ? '' : 'bg-panel-2'}`}
                  label={`${state.title} 미리보기`}
                  onLayout={setLayout}
                  // 진행 막대: 0.1초 단위로만 다시 그린다
                  progressTime={state.settings.progressLayer.visible ? Math.round(player.time * 10) / 10 : undefined}
                  // 가사 영상: 늘 재생 시각 기준. 플레이리스트: 재생 중에만 (곡 사이 화면 페이드)
                  clock={lyricsMode ? (anySynced && docs.length > 0 ? player : undefined) : player.playing && !usingPlaceholder ? player : undefined}
                />
                <VisualizerOverlay layer={state.settings.visualizerLayer} playing={player.playing} analyser={player.analyser} />
                <LayoutOverlay layout={layout} settings={state.settings} update={update} />
                {/* 좁은 화면: 미리보기 크게 보기 (위치를 손가락으로 다듬을 때). 세로 화면의 가로 영상은 이미 화면 너비를 다 써서 커질 자리가 없으니 감춘다 */}
                {(previewExpanded || landscape || state.settings.output.height > state.settings.output.width) && (
                <button
                  type="button"
                  onClick={() => setPreviewExpanded(!previewExpanded)}
                  aria-pressed={previewExpanded}
                  className="absolute right-1.5 bottom-1.5 z-10 flex min-h-9 items-center rounded-md bg-black/60 px-2.5 text-xs text-white lg:hidden"
                >
                  {previewExpanded ? '작게' : '크게'}
                </button>
                )}
              </div>
            </div>
            <div className="hidden flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-text-3 lg:flex">
              <span>
                {lyricsMode
                  ? `앨범아트·가사·곡 정보를 끌어서 옮길 수 있어요${placeholderLyrics ? ' · 가사를 넣기 전이라 예시 가사로 보여 줘요' : ''}`
                  : `제목·트랙리스트를 끌어서 옮길 수 있어요${usingPlaceholder ? ' · 곡이 없어서 예시 곡으로 보여 줘요' : ''}`}
              </span>
              <span className="flex items-center gap-2">
                <span className="tabular-nums" aria-live="polite">
                  {state.settings.output.width}×{state.settings.output.height} · {zoomPct ? `${zoomPct}%로 보는 중` : ''}
                </span>
                <button
                  type="button"
                  aria-pressed={actualSize}
                  onClick={() => setActualSize(!actualSize)}
                  className="min-h-8 rounded-md border border-line-strong px-2 text-text-2 hover:bg-panel-2 hover:text-text"
                >
                  {actualSize ? '화면에 맞추기' : '실제 크기로 보기'}
                </button>
              </span>
            </div>
            <Transport
              tracks={docs}
              playing={player.playing}
              time={player.time}
              index={player.index}
              error={player.error}
              onToggle={player.toggle}
              onSeek={player.seek}
              actions={
                !isDesktop && docs.length > 0 ? (
                  <button
                    type="button"
                    aria-expanded={timelineOpen}
                    onClick={() => {
                      // 타임라인은 곡·가사 탭 위에 펼쳐진다
                      if (!timelineOpen) {
                        setMobileView('tracks');
                        setPreviewExpanded(false);
                      }
                      setTimelineOpen(!timelineOpen);
                    }}
                    className={`flex min-h-10 shrink-0 items-center gap-1 rounded-lg border px-3 text-xs font-semibold ${timelineOpen ? 'border-accent text-accent' : 'border-line-strong text-text-2'}`}
                  >
                    타임라인
                    <span aria-hidden className={`transition-transform ${timelineOpen ? 'rotate-180' : ''}`}>▾</span>
                  </button>
                ) : undefined
              }
            >
              {isDesktop && timeline}
            </Transport>
          </div>
        </section>

        <aside
          aria-label="설정"
          className={`${mobileView !== 'tracks' && !previewExpanded ? 'flex' : 'hidden'} min-h-0 min-w-0 flex-1 flex-col bg-[#121216] lg:flex lg:max-w-[340px] lg:flex-[1_1_280px] lg:border-l lg:border-line`}
        >
          <div role="tablist" aria-label="설정 패널" className="hidden gap-1 border-b border-line p-3 lg:flex">
            {(
              [
                ['design', '디자인'],
                ['track', '곡 설정']
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => openTab(key)}
                className={`min-h-10 flex-1 rounded-lg text-[13px] font-semibold ${
                  tab === key ? 'bg-[#2A2A34] text-text' : 'text-text-2 hover:text-text'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto">
            {tab === 'track' && selected ? (
              <TrackSettingsPanel
                key={selected.id}
                pt={selected}
                projectBackground={state.settings.background}
                allowBackground={!lyricsMode}
                index={selectedIndex}
                onChange={(patch) => pts.update(selected.id, patch)}
                onPreview={() => player.playFrom(starts[selectedIndex] ?? 0)}
                onRemove={() => {
                  pts.remove(selected.id);
                  setSelectedId(null);
                }}
              />
            ) : tab === 'track' ? (
              // 곡을 고르지 않았을 때: 무엇을 하는 탭인지, 어떻게 여는지 알려 준다
              <div className="flex flex-col gap-3 p-5 text-sm">
                <p className="font-medium">곡 하나를 골라 따로 조절하는 곳이에요.</p>
                <ul className="list-disc space-y-1 pl-5 text-text-2">
                  <li>화면에 보일 제목·아티스트</li>
                  <li>구간 자르기 (시작·끝)</li>
                  <li>볼륨, 곡 뒤 무음</li>
                </ul>
                <p className="rounded-lg bg-panel-2 px-3 py-2.5 text-text-2">
                  {pts.tracks.length === 0
                    ? lyricsMode
                      ? '먼저 곡 패널(핸드폰: 아래 곡 탭)에서 곡을 넣어 주세요.'
                      : '먼저 플레이리스트(핸드폰: 아래 곡 탭)에서 음악을 추가해 주세요.'
                    : '플레이리스트에서 곡 이름을 누르면 여기에 그 곡의 설정이 나와요.'}
                </p>
              </div>
            ) : (
              <DesignPanel settings={state.settings} update={update} layout={layout} previewDoc={previewDoc} current={highlight} />
            )}
          </div>
        </aside>
      </div>

      {/* 좁은 화면 아래 탭 바 */}
      <nav aria-label="편집 패널" className="flex shrink-0 border-t border-line bg-[#111115] pb-[env(safe-area-inset-bottom)] lg:hidden">
        {(
          [
            ['tracks', lyricsMode ? '곡 · 가사' : '곡'],
            ['design', '디자인'],
            ['track', '곡 설정']
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={mobileView === key && !previewExpanded}
            onClick={() => {
              setPreviewExpanded(false);
              if (key === 'tracks') setMobileView('tracks');
              else openTab(key);
            }}
            className={`min-h-13 flex-1 text-[13px] font-semibold ${mobileView === key && !previewExpanded ? 'text-accent' : 'text-text-2'}`}
          >
            {label}
          </button>
        ))}
      </nav>

      <PromptDialog
        open={importOpen}
        title="링크로 가져오기"
        label="MP3·WAV 파일 링크 (구글 드라이브·드롭박스 공유 링크도 돼요. 유튜브·음원 사이트는 안 돼요)"
        initialValue=""
        confirmLabel={importBusy ? '가져오는 중…' : '가져오기'}
        maxLength={2000}
        pending={importBusy}
        error={importError}
        onSubmit={(url) => void importFromUrl(url)}
        onClose={() => {
          if (importBusy) return;
          setImportOpen(false);
          setImportError(null);
        }}
      />
      <LibraryDialog
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        onAdd={(ids) => void pts.add(ids)}
        maxAdd={room}
      />
    </div>
  );
}

function TopBar({
  state,
  dispatch,
  tracksBusy,
  trackCount,
  render
}: {
  state: EditorState;
  dispatch: Dispatch<EditorAction>;
  tracksBusy: boolean;
  trackCount: number;
  render: RenderJobDto | null;
}) {
  const err = titleError(state);
  return (
    <header className="flex items-center gap-2 border-b sm:gap-3 border-line bg-[#111115] px-4 py-2.5 sm:px-5">
      <Link to="/projects" className="flex min-h-11 min-w-11 items-center" aria-label="내 프로젝트로 돌아가기">
        <Logo compact />
      </Link>
      <span className="hidden text-text-3 sm:inline" aria-hidden>
        /
      </span>
      <label className="sr-only" htmlFor="project-title">
        프로젝트 이름
      </label>
      <input
        id="project-title"
        value={state.title}
        maxLength={120}
        onChange={(e) => dispatch({ type: 'setTitle', title: e.target.value })}
        aria-invalid={err ? true : undefined}
        title={err ?? undefined}
        className={`min-h-10 min-w-0 flex-1 rounded-lg sm:max-w-[22rem] border bg-transparent px-2.5 font-semibold outline-none hover:border-line-strong focus:border-accent ${
          err ? 'border-warn' : 'border-transparent'
        }`}
      />
      <SaveIndicator state={state} dispatch={dispatch} tracksBusy={tracksBusy} />
      <div className="hidden flex-1 sm:block" />
      {render && isActiveRender(render.status) && <RenderChip job={render} projectId={state.projectId} />}
      {trackCount > 0 ? (
        // 편집기를 떠날 때 남은 변경은 keepalive 로 저장된다 (useAutosave, useProjectTracks)
        <Link
          to={`/projects/${state.projectId}/export`}
          className="inline-flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-[10px] bg-accent px-4 font-semibold text-accent-ink hover:brightness-110"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
          </svg>
          MP4<span className="hidden sm:inline"> 만들기</span>
        </Link>
      ) : (
        <button
          type="button"
          disabled
          title="곡을 추가하면 영상을 만들 수 있어요"
          className="inline-flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-[10px] bg-accent px-4 font-semibold text-accent-ink opacity-50"
        >
          MP4<span className="hidden sm:inline"> 만들기</span>
        </button>
      )}
    </header>
  );
}

// 영상을 만드는 중일 때만 보이는 작은 상태 표시. 누르면 MP4 화면으로
function RenderChip({ job, projectId }: { job: RenderJobDto; projectId: string }) {
  const queued = job.status === 'QUEUED';
  const pct = Math.max(0, Math.min(100, Math.round(job.progress)));
  return (
    <Link
      to={`/projects/${projectId}/export`}
      role="status"
      aria-live="polite"
      className="flex min-h-10 min-w-28 flex-col justify-center gap-1 rounded-[10px] border border-line-strong px-3 text-xs hover:bg-panel-2"
    >
      <span className="tabular-nums">{queued ? RENDER_STATUS_LABEL.QUEUED : `${RENDER_STATUS_LABEL.PROCESSING} ${pct}%`}</span>
      {!queued && (
        <span className="h-1 overflow-hidden rounded-full bg-panel-2" aria-hidden>
          <span className="block h-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
        </span>
      )}
    </Link>
  );
}

// 편집 중에 영상 제작이 끝났을 때 알리는 줄
function RenderNotice({ job, onClose }: { job: RenderJobDto; onClose: () => void }) {
  const done = job.status === 'COMPLETED';
  const exportTo = `/projects/${job.projectId}/export`;
  const linkCls = 'inline-flex min-h-10 items-center rounded-lg border border-line-strong px-3 hover:bg-panel-2';
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-wrap items-center gap-3 border-b px-5 py-2.5 text-sm ${done ? 'border-line bg-panel-2' : 'border-warn/40 bg-warn/10'}`}
    >
      <p className="flex-1">{done ? '영상이 완성됐어요.' : `영상을 만들지 못했어요: ${job.error ?? '알 수 없는 오류'}`}</p>
      {done && job.output && (
        <a href={job.output.downloadUrl} download className="inline-flex min-h-10 items-center rounded-lg bg-accent px-3 font-semibold text-accent-ink">
          받기
        </a>
      )}
      <Link to={exportTo} className={linkCls}>
        MP4 화면으로
      </Link>
      <button type="button" onClick={onClose} className="min-h-10 rounded-lg border border-line-strong px-3 hover:bg-panel-2">
        닫기
      </button>
    </div>
  );
}

function SaveIndicator({ state, dispatch, tracksBusy }: { state: EditorState; dispatch: Dispatch<EditorAction>; tracksBusy: boolean }) {
  const designStatus = saveStatus(state);
  // 디자인은 저장됐어도 곡 편집이 서버로 가는 중이면 "저장 중"
  const status = designStatus === 'saved' && tracksBusy ? 'saving' : designStatus;
  const text: Record<typeof status, string> = {
    saved: '저장됨',
    dirty: '변경 사항 저장 대기',
    saving: '저장 중…',
    error: `저장 실패: ${state.error ?? ''}`,
    invalid: titleError(state) ?? '',
    conflict: '저장 충돌'
  };
  const color = status === 'error' || status === 'invalid' || status === 'conflict' ? 'text-warn' : 'text-text-3';
  return (
    <span role="status" aria-live="polite" className={`flex shrink-0 items-center gap-2 whitespace-nowrap text-xs ${color}`}>
      {status === 'saved' && (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5FCB8A" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M5 12l5 5L20 7" />
        </svg>
      )}
      {/* 핸드폰: 평소(저장됨·저장 중)에는 아이콘·짧게만, 문제가 있을 때는 글자 그대로 */}
      <span className={status === 'saved' || status === 'dirty' ? 'sr-only sm:not-sr-only' : ''}>{text[status]}</span>
      {status === 'error' && (
        <button
          type="button"
          onClick={() => dispatch({ type: 'retry' })}
          className="min-h-8 rounded-md border border-line-strong px-2 text-text hover:bg-panel-2"
        >
          다시 시도
        </button>
      )}
    </span>
  );
}

function ConflictBanner({ state, dispatch }: { state: EditorState; dispatch: Dispatch<EditorAction> }) {
  const theirs = state.conflict!;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 border-b border-warn/40 bg-warn/10 px-5 py-3 text-sm">
      <p className="flex-1">
        다른 탭이나 기기에서 이 프로젝트가 먼저 저장됐어요. 최신 내용을 불러오면 이 화면에서 바꾼 내용은 사라져요.
      </p>
      <button
        type="button"
        onClick={() => dispatch({ type: 'reload', project: theirs })}
        className="min-h-10 rounded-lg bg-accent px-3 font-semibold text-accent-ink"
      >
        최신 내용 불러오기
      </button>
      <button type="button" onClick={() => dispatch({ type: 'overwrite' })} className="min-h-10 rounded-lg border border-line-strong px-3 hover:bg-panel-2">
        내 변경으로 덮어쓰기
      </button>
    </div>
  );
}
