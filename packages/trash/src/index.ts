// 휴지통: 옮기기 · 복원 · 영구 삭제 · 저장 용량. API(사용자 요청)와 Worker(30일 자동 삭제)가 함께 쓴다.
//
// 지키는 규칙 (불변식):
// - 살아 있는 프로젝트는 살아 있는 음원·이미지만 쓴다.
//   → 살아 있는 프로젝트가 쓰는 음원·이미지는 휴지통에 넣을 수 없고,
//     프로젝트를 복원하면 그 프로젝트가 쓰는 음원·이미지도 함께 복원한다.
// - 파일은 영구 삭제할 때만 지운다. 어떤 프로젝트(휴지통 포함)나 진행 중인 렌더가 쓰는 파일은 영구 삭제하지 않는다.

import { Prisma, type PrismaClient } from '@prisma/client';
import { DEFAULT_STORAGE_QUOTA_BYTES, TRASH_RETENTION_DAYS, videoPosterKey, type StorageUsage } from '@outpaly/shared';
import type { FileStore } from '@outpaly/storage';

export class TrashError extends Error {
  constructor(
    public code: 'NOT_FOUND' | 'IN_USE' | 'IN_RENDER',
    message: string
  ) {
    super(message);
  }
}

type Db = PrismaClient | Prisma.TransactionClient;
const ACTIVE = Prisma.sql`('QUEUED','PREPARING','PROCESSING','UPLOADING')`;
const titles = (rows: { title: string }[]) => rows.map((r) => r.title).join(', ');

// ---------------------------------------------------------------- 휴지통으로

/** 프로젝트를 휴지통으로. 진행 중인 렌더는 취소한다 */
export async function trashProject(db: PrismaClient, userId: string, projectId: string) {
  const { count } = await db.project.updateMany({ where: { id: projectId, userId, deletedAt: null }, data: { deletedAt: new Date() } });
  if (count === 0) throw new TrashError('NOT_FOUND', '프로젝트를 찾을 수 없어요.');
  await db.renderJob.updateMany({ where: { projectId, status: 'QUEUED' }, data: { status: 'CANCELLED', cancelRequested: true, finishedAt: new Date() } });
  await db.renderJob.updateMany({ where: { projectId, status: { in: ['PREPARING', 'PROCESSING', 'UPLOADING'] } }, data: { cancelRequested: true } });
}

/** 살아 있는 프로젝트가 쓰는 음원은 휴지통에 넣을 수 없다 */
export async function trashTrack(db: PrismaClient, userId: string, trackId: string) {
  const track = await db.track.findFirst({ where: { id: trackId, userId, deletedAt: null } });
  if (!track) throw new TrashError('NOT_FOUND', '음악을 찾을 수 없어요.');
  const usedIn = await db.project.findMany({
    where: { userId, deletedAt: null, tracks: { some: { trackId } } },
    select: { title: true },
    take: 5
  });
  if (usedIn.length > 0) {
    throw new TrashError('IN_USE', `이 음악을 쓰는 프로젝트가 있어요: ${titles(usedIn)}. 프로젝트에서 먼저 빼 주세요.`);
  }
  await db.track.update({ where: { id: trackId }, data: { deletedAt: new Date() } });
}

/** 프로젝트(살아 있는 것) 중 이 이미지를 배경으로 쓰는 것 */
async function projectsUsingAsset(db: Db, userId: string, assetId: string, includeTrashed: boolean) {
  return db.$queryRaw<{ title: string }[]>`
    SELECT p.title FROM projects p
     WHERE p.user_id = ${userId}::uuid
       AND (p.settings -> 'background' ->> 'assetId' = ${assetId}
            OR p.settings -> 'background' ->> 'videoAssetId' = ${assetId}
            OR p.settings -> 'albumArtLayer' ->> 'assetId' = ${assetId}
            OR EXISTS (SELECT 1 FROM project_tracks pt WHERE pt.project_id = p.id AND (pt.background ->> 'assetId' = ${assetId} OR pt.background ->> 'videoAssetId' = ${assetId}))
            OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.settings -> 'lyricsLayer' -> 'lines') = 'array' THEN p.settings -> 'lyricsLayer' -> 'lines' ELSE '[]'::jsonb END) l
                        WHERE l -> 'background' ->> 'assetId' = ${assetId} OR l -> 'background' ->> 'videoAssetId' = ${assetId}))
       ${includeTrashed ? Prisma.empty : Prisma.sql`AND p.deleted_at IS NULL`}
     LIMIT 5`;
}

export async function trashAsset(db: PrismaClient, userId: string, assetId: string) {
  const asset = await db.asset.findFirst({ where: { id: assetId, userId, deletedAt: null } });
  if (!asset) throw new TrashError('NOT_FOUND', '이미지를 찾을 수 없어요.');
  const usedIn = await projectsUsingAsset(db, userId, assetId, false);
  if (usedIn.length > 0) {
    throw new TrashError('IN_USE', `이 이미지를 배경·앨범아트로 쓰는 프로젝트가 있어요: ${titles(usedIn)}. 배경(곡별 배경 포함)·앨범아트를 바꾼 뒤 지워 주세요.`);
  }
  await db.asset.update({ where: { id: assetId }, data: { deletedAt: new Date() } });
}

// ---------------------------------------------------------------- 복원

/** 프로젝트 복원. 그 프로젝트가 쓰는 음원·배경 이미지가 휴지통에 있으면 함께 꺼낸다 */
export async function restoreProject(db: PrismaClient, userId: string, projectId: string) {
  await db.$transaction(async (tx) => {
    const project = await tx.project.findFirst({ where: { id: projectId, userId, deletedAt: { not: null } } });
    if (!project) throw new TrashError('NOT_FOUND', '휴지통에 그 프로젝트가 없어요.');
    await tx.project.update({ where: { id: projectId }, data: { deletedAt: null, updatedAt: new Date() } });
    await tx.track.updateMany({
      where: { userId, deletedAt: { not: null }, projectTracks: { some: { projectId } } },
      data: { deletedAt: null }
    });
    // 프로젝트 배경 + 곡별 배경 + 가사 구간별 배경 + 앨범아트 이미지
    const pts = await tx.projectTrack.findMany({ where: { projectId }, select: { background: true } });
    type Bg = { assetId?: unknown; videoAssetId?: unknown } | null;
    const settings = project.settings as { background?: Bg; albumArtLayer?: { assetId?: unknown }; lyricsLayer?: { lines?: { background?: Bg }[] } } | null;
    const lineBgs = Array.isArray(settings?.lyricsLayer?.lines) ? settings.lyricsLayer.lines : [];
    const ids = [
      settings?.background?.assetId,
      settings?.background?.videoAssetId,
      settings?.albumArtLayer?.assetId,
      ...pts.flatMap((p) => [(p.background as Bg)?.assetId, (p.background as Bg)?.videoAssetId]),
      ...lineBgs.flatMap((l) => [l?.background?.assetId, l?.background?.videoAssetId])
    ]
      .filter((v): v is string => typeof v === 'string');
    if (ids.length > 0) {
      await tx.asset.updateMany({ where: { id: { in: ids }, userId, deletedAt: { not: null } }, data: { deletedAt: null } });
    }
  });
}

export async function restoreTrack(db: PrismaClient, userId: string, trackId: string) {
  const { count } = await db.track.updateMany({ where: { id: trackId, userId, deletedAt: { not: null } }, data: { deletedAt: null } });
  if (count === 0) throw new TrashError('NOT_FOUND', '휴지통에 그 음악이 없어요.');
}

export async function restoreAsset(db: PrismaClient, userId: string, assetId: string) {
  const { count } = await db.asset.updateMany({ where: { id: assetId, userId, deletedAt: { not: null } }, data: { deletedAt: null } });
  if (count === 0) throw new TrashError('NOT_FOUND', '휴지통에 그 이미지가 없어요.');
}

// ---------------------------------------------------------------- 영구 삭제

/** 휴지통의 프로젝트를 영구 삭제. 곡 연결·렌더 기록은 CASCADE, 렌더 결과 MP4 는 파일까지 지운다 */
export async function purgeProject(db: PrismaClient, store: FileStore, userId: string, projectId: string) {
  const project = await db.project.findFirst({ where: { id: projectId, userId, deletedAt: { not: null } }, select: { id: true } });
  if (!project) throw new TrashError('NOT_FOUND', '휴지통에 그 프로젝트가 없어요.');
  const outputs = await db.renderOutput.findMany({ where: { renderJob: { projectId } }, select: { storageKey: true } });
  await db.project.delete({ where: { id: projectId } });
  // 처리 중이던 렌더는 Worker 가 heartbeat 에서 "lost" 를 받고 멈춘다
  await Promise.all(outputs.map((o) => store.delete(o.storageKey).catch(() => undefined)));
}

/** 진행 중인 렌더가 이 파일을 쓰는지 (렌더 요청 때 찍은 스냅샷에 키가 들어 있다) */
async function usedByActiveRender(db: Db, userId: string, storageKey: string) {
  const r = await db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM render_jobs
     WHERE user_id = ${userId}::uuid AND status::text IN ${ACTIVE}
       AND position(${storageKey} in snapshot::text) > 0`;
  return Number(r[0]?.n ?? 0) > 0;
}

export async function purgeTrack(db: PrismaClient, store: FileStore, userId: string, trackId: string) {
  const track = await db.track.findFirst({ where: { id: trackId, userId, deletedAt: { not: null } } });
  if (!track) throw new TrashError('NOT_FOUND', '휴지통에 그 음악이 없어요.');
  const usedIn = await db.project.findMany({ where: { userId, tracks: { some: { trackId } } }, select: { title: true }, take: 5 });
  if (usedIn.length > 0) {
    throw new TrashError('IN_USE', `휴지통의 프로젝트가 이 음악을 쓰고 있어요: ${titles(usedIn)}. 그 프로젝트를 먼저 영구 삭제해 주세요.`);
  }
  if (await usedByActiveRender(db, userId, track.storageKey)) {
    throw new TrashError('IN_RENDER', '이 음악으로 영상을 만드는 중이에요. 완료된 뒤 삭제해 주세요.');
  }
  await db.track.delete({ where: { id: trackId } });
  await store.delete(track.storageKey);
}

export async function purgeAsset(db: PrismaClient, store: FileStore, userId: string, assetId: string) {
  const asset = await db.asset.findFirst({ where: { id: assetId, userId, deletedAt: { not: null } } });
  if (!asset) throw new TrashError('NOT_FOUND', '휴지통에 그 이미지가 없어요.');
  const usedIn = await projectsUsingAsset(db, userId, assetId, true);
  if (usedIn.length > 0) {
    throw new TrashError('IN_USE', `휴지통의 프로젝트가 이 이미지를 쓰고 있어요: ${titles(usedIn)}. 그 프로젝트를 먼저 영구 삭제해 주세요.`);
  }
  if (await usedByActiveRender(db, userId, asset.storageKey)) {
    throw new TrashError('IN_RENDER', '이 이미지로 영상을 만드는 중이에요. 완료된 뒤 삭제해 주세요.');
  }
  await db.asset.delete({ where: { id: assetId } });
  await store.delete(asset.storageKey);
  // 영상이면 첫 화면 그림도
  if (asset.type === 'VIDEO') await store.delete(videoPosterKey(asset.storageKey)).catch(() => undefined);
}

/**
 * 휴지통 비우기 (before 가 있으면 그 시각 전에 휴지통에 들어간 것만 — 30일 자동 삭제).
 * 프로젝트를 먼저 지워야 그 프로젝트가 쓰던 음원·이미지가 풀린다. 지금 지울 수 없는 것은 건너뛰고 센다.
 */
export async function purgeTrash(db: PrismaClient, store: FileStore, opts: { userId?: string; before?: Date } = {}) {
  const where = {
    ...(opts.userId ? { userId: opts.userId } : {}),
    deletedAt: opts.before ? { lt: opts.before } : { not: null }
  };
  let purged = 0;
  let skipped = 0;
  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
      purged++;
    } catch (e) {
      if (e instanceof TrashError) skipped++;
      else throw e;
    }
  };
  for (const p of await db.project.findMany({ where, select: { id: true, userId: true } })) await run(() => purgeProject(db, store, p.userId, p.id));
  for (const t of await db.track.findMany({ where, select: { id: true, userId: true } })) await run(() => purgeTrack(db, store, t.userId, t.id));
  for (const a of await db.asset.findMany({ where, select: { id: true, userId: true } })) await run(() => purgeAsset(db, store, a.userId, a.id));
  return { purged, skipped };
}

/** 30일 지난 휴지통 항목 자동 삭제 (Worker) */
export function purgeExpired(db: PrismaClient, store: FileStore, now = new Date()) {
  return purgeTrash(db, store, { before: new Date(now.getTime() - TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000) });
}

// ---------------------------------------------------------------- 저장 용량

/** 사용량 (휴지통 포함). 음원 + 이미지 + 렌더 결과 MP4 */
export async function storageUsage(db: Db, userId: string): Promise<StorageUsage> {
  const [row] = await db.$queryRaw<{ used: bigint | null; trash: bigint | null; quota: bigint | null }[]>`
    SELECT
      (SELECT coalesce(sum(size_bytes), 0) FROM tracks WHERE user_id = ${userId}::uuid)
      + (SELECT coalesce(sum(size_bytes), 0) FROM assets WHERE user_id = ${userId}::uuid)
      + (SELECT coalesce(sum(o.size_bytes), 0) FROM render_outputs o JOIN render_jobs j ON j.id = o.render_job_id WHERE j.user_id = ${userId}::uuid)
        AS used,
      (SELECT coalesce(sum(size_bytes), 0) FROM tracks WHERE user_id = ${userId}::uuid AND deleted_at IS NOT NULL)
      + (SELECT coalesce(sum(size_bytes), 0) FROM assets WHERE user_id = ${userId}::uuid AND deleted_at IS NOT NULL)
      + (SELECT coalesce(sum(o.size_bytes), 0) FROM render_outputs o JOIN render_jobs j ON j.id = o.render_job_id
           JOIN projects p ON p.id = j.project_id WHERE j.user_id = ${userId}::uuid AND p.deleted_at IS NOT NULL)
        AS trash,
      (SELECT storage_quota_bytes FROM users WHERE id = ${userId}::uuid) AS quota`;
  return {
    usedBytes: Number(row?.used ?? 0),
    trashBytes: Number(row?.trash ?? 0),
    quotaBytes: Number(row?.quota ?? DEFAULT_STORAGE_QUOTA_BYTES)
  };
}

/** 이만큼 더 올려도 되는지. 넘치면 사용량을 담아 돌려준다 */
export async function checkQuota(db: Db, userId: string, addBytes: number): Promise<{ ok: true } | { ok: false; usage: StorageUsage }> {
  const usage = await storageUsage(db, userId);
  return usage.usedBytes + addBytes <= usage.quotaBytes ? { ok: true } : { ok: false, usage };
}

// ---------------------------------------------------------------- 탈퇴

/**
 * 계정과 그 사용자의 모든 데이터를 지운다 (되돌릴 수 없음): 프로젝트·음원·이미지·영상·렌더 결과·세션·템플릿, 그리고 저장소의 파일.
 * 진행 중인 렌더는 먼저 취소 요청을 남긴다 (Worker 는 작업이 사라지면 결과를 올리지 못하고 끝난다).
 */
export async function deleteAccount(db: PrismaClient, store: FileStore, userId: string): Promise<{ files: number }> {
  const [tracks, assets, outputs] = await Promise.all([
    db.track.findMany({ where: { userId }, select: { storageKey: true } }),
    db.asset.findMany({ where: { userId }, select: { storageKey: true, type: true } }),
    db.renderOutput.findMany({ where: { renderJob: { userId } }, select: { storageKey: true } })
  ]);
  const keys = [
    ...tracks.map((t) => t.storageKey),
    ...assets.flatMap((a) => (a.type === 'VIDEO' ? [a.storageKey, videoPosterKey(a.storageKey)] : [a.storageKey])),
    ...outputs.map((o) => o.storageKey)
  ];
  await db.renderJob.updateMany({ where: { userId, status: 'QUEUED' }, data: { status: 'CANCELLED', cancelRequested: true, finishedAt: new Date() } });
  await db.renderJob.updateMany({ where: { userId, status: { in: ['PREPARING', 'PROCESSING', 'UPLOADING'] } }, data: { cancelRequested: true } });
  // 프로젝트(→ 프로젝트 곡)를 먼저 지워야 음원을 지울 수 있다 (project_tracks → tracks 는 RESTRICT)
  await db.$transaction([db.project.deleteMany({ where: { userId } }), db.user.delete({ where: { id: userId } })]);
  // 파일은 DB 를 지운 뒤에 (중간에 실패해도 남는 것은 쓰이지 않는 파일뿐이다)
  await Promise.all(keys.map((k) => store.delete(k).catch(() => undefined)));
  return { files: keys.length };
}
