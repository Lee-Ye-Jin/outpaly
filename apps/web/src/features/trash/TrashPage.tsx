// 휴지통: 지운 프로젝트·음원·이미지를 30일 동안 보관. 복원하거나 영구 삭제한다.
import { useCallback, useEffect, useState } from 'react';
import { TRASH_RETENTION_DAYS, formatBytes, type StorageUsage, type TrashKind, type TrashResponse } from '@outpaly/shared';
import { formatTime } from '@outpaly/editor-core';
import { AppHeader } from '../../components/AppHeader.tsx';
import { ConfirmDialog } from '../../components/Dialog.tsx';
import { StorageMeter } from '../../components/StorageMeter.tsx';
import { ApiRequestError } from '../../services/api.ts';
import { trashApi } from '../../services/trash-api.ts';

const dateFmt = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric' });
const messageOf = (e: unknown, fallback: string) => (e instanceof ApiRequestError ? e.message : fallback);

function daysLeft(purgeAt: string) {
  const d = Math.ceil((new Date(purgeAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000));
  return d <= 0 ? '곧 삭제' : `${d}일 남음`;
}

type Pending = { kind: 'none' } | { kind: 'purge'; item: { kind: TrashKind; id: string; name: string } } | { kind: 'empty' };

export function TrashPage() {
  const [data, setData] = useState<TrashResponse | null>(null);
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Pending>({ kind: 'none' });

  const reload = useCallback(async () => {
    try {
      const [t, u] = await Promise.all([trashApi.list(), trashApi.usage()]);
      setData(t);
      setUsage(u.storage);
    } catch (e) {
      setError(messageOf(e, '휴지통을 불러오지 못했어요.'));
    }
  }, []);
  useEffect(() => void reload(), [reload]);

  async function act(key: string, fn: () => Promise<unknown>, done: string) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(done);
      await reload();
    } catch (e) {
      setError(messageOf(e, '처리하지 못했어요.'));
    } finally {
      setBusy(null);
    }
  }

  async function confirmDialog() {
    if (dialog.kind === 'purge') {
      const { kind, id, name } = dialog.item;
      setDialog({ kind: 'none' });
      await act(`${kind}:${id}`, () => trashApi.purge(kind, id), `영구 삭제했어요: ${name}`);
    } else if (dialog.kind === 'empty') {
      setDialog({ kind: 'none' });
      setBusy('empty');
      setError(null);
      try {
        const r = await trashApi.empty();
        setNotice(
          r.skipped > 0
            ? `${r.purged}개를 영구 삭제했어요. ${r.skipped}개는 영상을 만드는 중이라 남겨 뒀어요.`
            : `${r.purged}개를 영구 삭제했어요.`
        );
        await reload();
      } catch (e) {
        setError(messageOf(e, '휴지통을 비우지 못했어요.'));
      } finally {
        setBusy(null);
      }
    }
  }

  const total = data ? data.projects.length + data.tracks.length + data.assets.length : 0;

  const Row = (p: { kind: TrashKind; id: string; name: string; meta: string; purgeAt: string; thumb?: string }) => (
    <li className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3">
      {p.thumb && <img src={p.thumb} alt="" className="h-10 w-16 rounded-md bg-panel-2 object-cover" />}
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{p.name}</span>
        <span className="text-xs text-text-3">
          {p.meta} · <span className="tabular-nums">{daysLeft(p.purgeAt)}</span>
        </span>
      </div>
      <button
        type="button"
        disabled={busy !== null}
        onClick={() => void act(`${p.kind}:${p.id}`, () => trashApi.restore(p.kind, p.id), `복원했어요: ${p.name}`)}
        className="min-h-9 rounded-lg border border-line-strong px-3 text-sm hover:bg-panel-2 disabled:opacity-50"
      >
        복원
      </button>
      <button
        type="button"
        disabled={busy !== null}
        onClick={() => setDialog({ kind: 'purge', item: { kind: p.kind, id: p.id, name: p.name } })}
        className="min-h-9 rounded-lg px-3 text-sm text-[#FF9B85] hover:bg-[#4A2A22]/30 disabled:opacity-50"
      >
        영구 삭제
      </button>
    </li>
  );

  return (
    <div className="min-h-screen">
      <AppHeader />
      <main className="mx-auto flex max-w-4xl flex-col gap-7 px-4 py-10 sm:px-6">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex-1">
            <h1 className="font-display text-3xl font-bold tracking-tight">휴지통</h1>
            <p className="mt-1.5 text-text-2">
              지운 항목은 {TRASH_RETENTION_DAYS}일 동안 보관하고 그 뒤 자동으로 영구 삭제돼요. 휴지통도 저장 공간에 포함돼요.
            </p>
          </div>
          <button
            type="button"
            disabled={total === 0 || busy !== null}
            onClick={() => setDialog({ kind: 'empty' })}
            className="min-h-11 rounded-lg border border-[#4A2A22] px-4 text-sm font-semibold text-[#FF9B85] hover:bg-[#4A2A22]/30 disabled:opacity-40"
          >
            {busy === 'empty' ? '비우는 중…' : '휴지통 비우기'}
          </button>
        </div>

        <StorageMeter usage={usage} />

        {notice && (
          <p role="status" className="rounded-lg border border-[#22432F] bg-[#13241C] px-3 py-2 text-sm text-ok">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
            {error}
          </p>
        )}

        {data === null && !error && <p className="text-text-3">불러오는 중…</p>}
        {data && total === 0 && (
          <div className="rounded-2xl border border-dashed border-line-strong px-6 py-14 text-center text-text-2">휴지통이 비어 있어요.</div>
        )}

        {data && data.projects.length > 0 && (
          <section aria-labelledby="trash-projects" className="flex flex-col gap-2.5">
            <h2 id="trash-projects" className="text-sm font-semibold text-text-2">
              프로젝트 {data.projects.length}
            </h2>
            <ul className="flex flex-col gap-2">
              {data.projects.map((p) => (
                <Row
                  key={p.id}
                  kind="projects"
                  id={p.id}
                  name={p.title}
                  purgeAt={p.purgeAt}
                  meta={`${p.trackCount}곡${p.sizeBytes > 0 ? ` · 만든 영상 ${formatBytes(p.sizeBytes)}` : ''} · ${dateFmt.format(new Date(p.deletedAt))} 삭제`}
                />
              ))}
            </ul>
            <p className="text-xs text-text-3">프로젝트를 복원하면 그 프로젝트가 쓰던 음원·배경 이미지도 함께 돌아와요.</p>
          </section>
        )}

        {data && data.tracks.length > 0 && (
          <section aria-labelledby="trash-tracks" className="flex flex-col gap-2.5">
            <h2 id="trash-tracks" className="text-sm font-semibold text-text-2">
              음악 {data.tracks.length}
            </h2>
            <ul className="flex flex-col gap-2">
              {data.tracks.map((t) => (
                <Row
                  key={t.id}
                  kind="tracks"
                  id={t.id}
                  name={t.title}
                  purgeAt={t.purgeAt}
                  meta={`${t.artist ?? '—'} · ${formatTime(t.duration)} · ${formatBytes(t.sizeBytes)}`}
                />
              ))}
            </ul>
          </section>
        )}

        {data && data.assets.length > 0 && (
          <section aria-labelledby="trash-assets" className="flex flex-col gap-2.5">
            <h2 id="trash-assets" className="text-sm font-semibold text-text-2">
              이미지 {data.assets.length}
            </h2>
            <ul className="flex flex-col gap-2">
              {data.assets.map((a) => (
                <Row
                  key={a.id}
                  kind="assets"
                  id={a.id}
                  name={`${a.width}×${a.height} 이미지`}
                  purgeAt={a.purgeAt}
                  thumb={a.url}
                  meta={formatBytes(a.sizeBytes)}
                />
              ))}
            </ul>
          </section>
        )}
      </main>

      <ConfirmDialog
        open={dialog.kind !== 'none'}
        title={dialog.kind === 'empty' ? '휴지통을 비울까요?' : '영구 삭제할까요?'}
        message={
          dialog.kind === 'empty'
            ? `휴지통의 항목 ${total}개를 영구 삭제해요. 되돌릴 수 없어요. 영상을 만드는 중인 파일은 남겨 둬요.`
            : dialog.kind === 'purge'
              ? `${dialog.item.name} — 영구 삭제하면 되돌릴 수 없어요.`
              : null
        }
        confirmLabel={dialog.kind === 'empty' ? '비우기' : '영구 삭제'}
        danger
        onConfirm={() => void confirmDialog()}
        onClose={() => setDialog({ kind: 'none' })}
      />
    </div>
  );
}
