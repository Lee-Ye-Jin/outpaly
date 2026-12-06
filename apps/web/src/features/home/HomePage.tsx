import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { RENDER_STATUS_LABEL, formatBytes, isActiveRender, type ProjectSummary, type RenderListItemDto, type StorageUsage } from '@outpaly/shared';
import { AppHeader } from '../../components/AppHeader.tsx';
import { StorageMeter } from '../../components/StorageMeter.tsx';
import { useAuth } from '../auth/AuthContext.tsx';
import { ApiRequestError, projectsApi } from '../../services/api.ts';
import { rendersApi } from '../../services/renders-api.ts';
import { trashApi } from '../../services/trash-api.ts';
import { ProjectCard } from '../projects/ProjectCard.tsx';
import { useCreateProject } from '../projects/useCreateProject.ts';

const dateFmt = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const noop = () => undefined;

function RenderRow({ r }: { r: RenderListItemDto }) {
  const active = isActiveRender(r.status);
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-3.5 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <Link to={`/projects/${r.projectId}/export`} className="block truncate font-medium hover:text-accent">
          {r.projectTitle}
        </Link>
        <p className="mt-0.5 text-xs text-text-3">
          {dateFmt.format(new Date(r.createdAt))} · {r.width}×{r.height}
          {r.output && <> · {formatBytes(r.output.sizeBytes)}</>}
        </p>
      </div>
      {active ? (
        <div className="flex items-center gap-3 sm:w-56">
          <div role="progressbar" aria-label={`${r.projectTitle} 진행률`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={r.progress} className="h-1.5 flex-1 overflow-hidden rounded bg-line">
            <div className="h-full bg-accent transition-[width]" style={{ width: `${r.progress}%` }} />
          </div>
          <span className="w-24 shrink-0 text-right text-xs text-warn tabular-nums">
            {RENDER_STATUS_LABEL[r.status]} {r.progress}%
          </span>
        </div>
      ) : r.status === 'COMPLETED' && r.output ? (
        <a href={r.output.downloadUrl} className="inline-flex min-h-10 items-center justify-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-110">
          MP4 받기
        </a>
      ) : (
        <span className="text-xs text-warn">{RENDER_STATUS_LABEL[r.status]}</span>
      )}
    </li>
  );
}

export function HomePage() {
  const { state: auth } = useAuth();
  const { creating, error: createError, create } = useCreateProject();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [renders, setRenders] = useState<RenderListItemDto[] | null>(null);
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    projectsApi
      .list(ctrl.signal)
      .then(({ projects }) => setProjects(projects))
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setError(e instanceof ApiRequestError ? e.message : '목록을 불러오지 못했어요.');
      });
    trashApi
      .usage(ctrl.signal)
      .then((r) => setUsage(r.storage))
      .catch(noop); // 용량 표시는 없어도 홈은 쓸 수 있다
    return () => ctrl.abort();
  }, []);

  const loadRenders = useCallback((signal?: AbortSignal) => {
    return rendersApi
      .list(10, signal)
      .then(({ renders }) => setRenders(renders))
      .catch(noop);
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    void loadRenders(ctrl.signal);
    return () => ctrl.abort();
  }, [loadRenders]);

  // 만드는 중인 영상이 있는 동안만 3초마다 새로 불러온다
  const anyActive = !!renders?.some((r) => isActiveRender(r.status));
  useEffect(() => {
    if (!anyActive) return;
    const ctrl = new AbortController();
    const id = setInterval(() => void loadRenders(ctrl.signal), 3000);
    return () => {
      clearInterval(id);
      ctrl.abort();
    };
  }, [anyActive, loadRenders]);

  const name = auth.user?.displayName ?? auth.user?.email.split('@')[0];
  const recent = projects ? [...projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4) : null;
  const active = renders?.filter((r) => isActiveRender(r.status)) ?? [];
  const done = renders?.filter((r) => r.status === 'COMPLETED' && r.output).slice(0, 5) ?? [];

  return (
    <div className="min-h-screen">
      <AppHeader />
      <main className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-8 sm:px-6 sm:py-10">
        <section className="flex flex-col gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">{name}님, 안녕하세요</h1>
            <p className="mt-1.5 text-text-2">오늘은 어떤 영상을 만들어 볼까요?</p>
          </div>
          <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-3">
            <button
              type="button"
              onClick={() => void create('playlist')}
              disabled={creating !== null}
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-accent px-4 font-semibold text-accent-ink hover:brightness-110 disabled:opacity-60"
            >
              {creating === 'playlist' ? '만드는 중…' : '새 플레이리스트'}
            </button>
            <button
              type="button"
              onClick={() => void create('lyrics')}
              disabled={creating !== null}
              className="inline-flex min-h-12 items-center justify-center rounded-xl border border-line-strong px-4 font-semibold hover:bg-panel-2 disabled:opacity-60"
            >
              {creating === 'lyrics' ? '만드는 중…' : '새 가사 영상'}
            </button>
            <Link to="/music" className="inline-flex min-h-12 items-center justify-center rounded-xl border border-line-strong px-4 font-semibold hover:bg-panel-2">
              노래 올리기
            </Link>
          </div>
          {createError && (
            <p role="alert" className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
              {createError}
            </p>
          )}
        </section>

        <section aria-labelledby="recent-title" className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <h2 id="recent-title" className="font-display text-xl font-bold">
              이어서 작업
            </h2>
            <div className="flex-1" />
            <Link to="/projects" className="flex min-h-10 items-center rounded-lg px-2 text-sm text-accent hover:underline">
              모든 프로젝트
            </Link>
          </div>
          {error && (
            <p role="alert" className="text-warn">
              {error}
            </p>
          )}
          {!recent && !error && (
            <p className="text-text-3" role="status">
              불러오는 중…
            </p>
          )}
          {recent && recent.length === 0 && (
            <div className="rounded-2xl border border-dashed border-line-strong px-6 py-10 text-center">
              <p className="font-medium">아직 프로젝트가 없어요.</p>
              <p className="mt-1 text-sm text-text-2">위의 버튼으로 첫 영상을 만들어 보세요.</p>
            </div>
          )}
          {recent && recent.length > 0 && (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
              {recent.map((p) => (
                <ProjectCard key={p.id} project={p} onRename={noop} onDuplicate={noop} onDelete={noop} compact />
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="renders-title" className="flex flex-col gap-4">
          <h2 id="renders-title" className="font-display text-xl font-bold">
            영상
          </h2>
          {renders === null && (
            <p className="text-text-3" role="status">
              불러오는 중…
            </p>
          )}
          {renders && active.length === 0 && done.length === 0 && (
            <p className="rounded-2xl border border-dashed border-line-strong px-6 py-8 text-center text-sm text-text-2">아직 만든 영상이 없어요. 프로젝트에서 "MP4 만들기"를 눌러 보세요.</p>
          )}
          {active.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-medium text-text-2">만드는 중</h3>
              <ul className="flex flex-col gap-2" aria-live="polite">
                {active.map((r) => (
                  <RenderRow key={r.id} r={r} />
                ))}
              </ul>
            </div>
          )}
          {done.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-medium text-text-2">완성된 영상</h3>
              <ul className="flex flex-col gap-2">
                {done.map((r) => (
                  <RenderRow key={r.id} r={r} />
                ))}
              </ul>
            </div>
          )}
        </section>

        <StorageMeter usage={usage} />
      </main>
    </div>
  );
}
