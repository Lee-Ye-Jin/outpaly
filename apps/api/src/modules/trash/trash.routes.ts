// 휴지통 · 저장 용량 API
//   GET    /api/trash                      휴지통 목록 (프로젝트·음원·이미지)
//   POST   /api/trash/:kind/:id/restore    복원
//   DELETE /api/trash/:kind/:id            영구 삭제
//   DELETE /api/trash                      휴지통 비우기 (지금 지울 수 없는 것은 건너뜀)
//   GET    /api/usage                      저장 용량

import { Router, type RequestHandler } from 'express';
import { purgeAt, type EmptyTrashResponse, type StorageUsageResponse, type TrashKind, type TrashResponse } from '@outpaly/shared';
import {
  purgeAsset,
  purgeProject,
  purgeTrack,
  purgeTrash,
  restoreAsset,
  restoreProject,
  restoreTrack,
  storageUsage,
  TrashError
} from '@outpaly/trash';
import { prisma } from '../../lib/prisma.ts';
import { storage } from '../../lib/storage/index.ts';
import { isUuid } from '../../lib/validate.ts';
import { HttpError } from '../../middleware/error.ts';
import { currentUser, requireAuth } from '../../middleware/auth.ts';

export const trashRouter = Router();
trashRouter.use(requireAuth);

const KIND_LABEL: Record<TrashKind, string> = { projects: 'PROJECT', tracks: 'TRACK', assets: 'ASSET' };

/** TrashError → HTTP (예: IN_USE → 409 TRACK_IN_USE) */
export function toHttpError(e: unknown, kind: TrashKind): unknown {
  if (!(e instanceof TrashError)) return e;
  const status = e.code === 'NOT_FOUND' ? 404 : 409;
  return new HttpError(status, `${KIND_LABEL[kind]}_${e.code}`, e.message);
}

function parseKind(v: unknown): TrashKind {
  if (v === 'projects' || v === 'tracks' || v === 'assets') return v;
  throw new HttpError(404, 'NOT_FOUND', '요청한 API 가 없습니다.');
}

trashRouter.get('/', async (req, res) => {
  const user = currentUser(req);
  const trashed = { userId: user.id, deletedAt: { not: null } } as const;
  const [projects, tracks, assets] = await Promise.all([
    prisma.project.findMany({
      where: trashed,
      orderBy: { deletedAt: 'desc' },
      include: { _count: { select: { tracks: true } }, renderJobs: { select: { outputs: { select: { sizeBytes: true } } } } }
    }),
    prisma.track.findMany({ where: trashed, orderBy: { deletedAt: 'desc' } }),
    prisma.asset.findMany({ where: trashed, orderBy: { deletedAt: 'desc' } })
  ]);
  const when = (d: Date) => ({ deletedAt: d.toISOString(), purgeAt: purgeAt(d).toISOString() });
  const body: TrashResponse = {
    projects: projects.map((p) => ({
      id: p.id,
      title: p.title,
      trackCount: p._count.tracks,
      // 프로젝트 자체 파일은 렌더 결과뿐 (음원·이미지는 따로 센다)
      sizeBytes: p.renderJobs.flatMap((j) => j.outputs).reduce((s, o) => s + Number(o.sizeBytes), 0),
      ...when(p.deletedAt!)
    })),
    tracks: tracks.map((t) => ({ id: t.id, title: t.title, artist: t.artist, duration: t.duration, sizeBytes: Number(t.sizeBytes), ...when(t.deletedAt!) })),
    assets: assets.map((a) => ({
      id: a.id,
      width: a.width ?? 0,
      height: a.height ?? 0,
      url: `/api/trash/assets/${a.id}/file`,
      sizeBytes: Number(a.sizeBytes),
      ...when(a.deletedAt!)
    }))
  };
  res.json(body);
});

/** 휴지통 이미지 미리보기 (본인 것만) */
trashRouter.get('/assets/:id/file', async (req, res) => {
  const user = currentUser(req);
  const id = req.params.id;
  if (!isUuid(id)) throw new HttpError(404, 'ASSET_NOT_FOUND', '이미지를 찾을 수 없어요.');
  const a = await prisma.asset.findFirst({ where: { id, userId: user.id, deletedAt: { not: null } } });
  if (!a) throw new HttpError(404, 'ASSET_NOT_FOUND', '이미지를 찾을 수 없어요.');
  await storage.sendFile(res, a.storageKey, { contentType: a.mimeType });
});

trashRouter.post('/:kind/:id/restore', async (req, res) => {
  const user = currentUser(req);
  const kind = parseKind(req.params.kind);
  const id = req.params.id;
  if (!isUuid(id)) throw toHttpError(new TrashError('NOT_FOUND', '휴지통에 없어요.'), kind);
  try {
    if (kind === 'projects') await restoreProject(prisma, user.id, id);
    else if (kind === 'tracks') await restoreTrack(prisma, user.id, id);
    else await restoreAsset(prisma, user.id, id);
  } catch (e) {
    throw toHttpError(e, kind);
  }
  res.status(204).end();
});

trashRouter.delete('/:kind/:id', async (req, res) => {
  const user = currentUser(req);
  const kind = parseKind(req.params.kind);
  const id = req.params.id;
  if (!isUuid(id)) throw toHttpError(new TrashError('NOT_FOUND', '휴지통에 없어요.'), kind);
  try {
    if (kind === 'projects') await purgeProject(prisma, storage, user.id, id);
    else if (kind === 'tracks') await purgeTrack(prisma, storage, user.id, id);
    else await purgeAsset(prisma, storage, user.id, id);
  } catch (e) {
    throw toHttpError(e, kind);
  }
  res.status(204).end();
});

trashRouter.delete('/', async (req, res) => {
  const user = currentUser(req);
  const { purged, skipped } = await purgeTrash(prisma, storage, { userId: user.id });
  const body: EmptyTrashResponse = { purged, skipped, storage: await storageUsage(prisma, user.id) };
  res.json(body);
});

export const usageHandler: RequestHandler = async (req, res) => {
  const body: StorageUsageResponse = { storage: await storageUsage(prisma, currentUser(req).id) };
  res.json(body);
};
