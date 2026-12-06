// 내 음악(원본 음원) API
//   POST /upload-url  → 업로드 주소 발급 (S3 presigned URL 과 같은 흐름)
//   (브라우저가 그 주소로 파일을 PUT)
//   POST /complete    → 파일 내용 검사 후 tracks 에 등록
//   POST /import-url  → 링크에서 받아 같은 검사 후 등록 (url-import.ts)
//   GET  /            → 내 음악 목록
//   GET  /:id/stream  → 재생 (Range 지원)
//   POST /lookup-link → 유튜브·스포티파이 링크에서 제목·가수만 읽기 (음원은 받지 않음, link-info.ts)
//   PATCH  /:id       → 제목·아티스트·사용 권리·원곡 링크·출처 표시 바꾸기
//   DELETE /:id      → 휴지통으로 (프로젝트에서 쓰는 중이면 409)

import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import {
  ACCEPTED_AUDIO,
  CompleteTrackUploadInput,
  ImportTrackUrlInput,
  LookupTrackLinkInput,
  MAX_TRACK_BYTES,
  RequestTrackUploadInput,
  UpdateTrackInput,
  titleFromFilename,
  type TrackListResponse,
  type TrackResponse,
  type UploadTarget
} from '@outpaly/shared';
import { prisma } from '../../lib/prisma.ts';
import { storage, trackKeyPrefix } from '../../lib/storage/index.ts';
import { isUuid, parseBody } from '../../lib/validate.ts';
import { HttpError } from '../../middleware/error.ts';
import { currentUser, requireAuth } from '../../middleware/auth.ts';
import { analyzeAudio, UnsupportedAudioError } from './audio.ts';
import { toTrackDto } from './dto.ts';
import { trashTrack } from '@outpaly/trash';
import { assertQuota } from '../../lib/quota.ts';
import { toHttpError } from '../trash/trash.routes.ts';
import { LinkInfoError, lookupMusicLink } from './link-info.ts';
import { directDownloadUrl } from './url-import.ts';
import { importTrackFromUrl } from './import.ts';

export const tracksRouter = Router();
tracksRouter.use(requireAuth);

const UPLOAD_URL_TTL_SECONDS = 15 * 60;
const notFound = () => new HttpError(404, 'TRACK_NOT_FOUND', '음악을 찾을 수 없어요.');

async function findOwnedTrack(userId: string, id: unknown) {
  if (!isUuid(id)) throw notFound();
  const track = await prisma.track.findFirst({ where: { id, userId, deletedAt: null } });
  if (!track) throw notFound();
  return track;
}

tracksRouter.get('/', async (req, res) => {
  const user = currentUser(req);
  const tracks = await prisma.track.findMany({ where: { userId: user.id, deletedAt: null }, orderBy: { createdAt: 'desc' } });
  const body: TrackListResponse = { tracks: tracks.map(toTrackDto) };
  res.json(body);
});

tracksRouter.post('/upload-url', async (req, res) => {
  const user = currentUser(req);
  const input = parseBody(RequestTrackUploadInput, req.body);
  await assertQuota(user.id, input.sizeBytes);
  const ext = ACCEPTED_AUDIO[input.mimeType][0];
  const key = `${trackKeyPrefix(user.id)}${randomUUID()}${ext}`;
  const target = await storage.createUploadTarget({
    key,
    contentType: input.mimeType,
    maxBytes: MAX_TRACK_BYTES,
    expiresIn: UPLOAD_URL_TTL_SECONDS
  });
  const body: UploadTarget = { key, url: target.url, method: target.method, headers: target.headers, expiresAt: target.expiresAt.toISOString() };
  res.status(201).json(body);
});

tracksRouter.post('/complete', async (req, res) => {
  const user = currentUser(req);
  const input = parseBody(CompleteTrackUploadInput, req.body);

  // 내 폴더의 키인지 확인 (다른 사용자의 파일을 내 것으로 등록하지 못하게)
  if (!input.key.startsWith(trackKeyPrefix(user.id)) || input.key.includes('..')) {
    throw new HttpError(403, 'FORBIDDEN_KEY', '이 파일을 등록할 수 없어요.');
  }
  const existing = await prisma.track.findFirst({ where: { storageKey: input.key, userId: user.id } });
  if (existing) {
    const body: TrackResponse = { track: toTrackDto(existing) };
    res.json(body); // 같은 파일로 두 번 complete → 이미 등록된 것을 돌려준다
    return;
  }
  const stat = await storage.stat(input.key);
  if (!stat) throw new HttpError(400, 'UPLOAD_MISSING', '업로드된 파일이 없어요. 다시 업로드해 주세요.');
  // 실제 크기로 한 번 더 (동시에 여러 개를 올리면 업로드 주소를 줄 때의 확인만으로는 넘칠 수 있다)
  try {
    await assertQuota(user.id, stat.size);
  } catch (e) {
    await storage.delete(input.key);
    throw e;
  }

  let info;
  try {
    info = await storage.withLocalFile(input.key, analyzeAudio);
  } catch (e) {
    if (e instanceof UnsupportedAudioError) {
      await storage.delete(input.key);
      throw new HttpError(400, 'UNSUPPORTED_AUDIO', e.message);
    }
    throw e;
  }

  const track = await prisma.track.create({
    data: {
      userId: user.id,
      title: info.title ?? titleFromFilename(input.filename),
      artist: info.artist,
      storageKey: input.key,
      mimeType: info.mimeType,
      sizeBytes: BigInt(stat.size),
      duration: info.duration
    }
  });
  const body: TrackResponse = { track: toTrackDto(track) };
  res.status(201).json(body);
});

tracksRouter.post('/import-url', async (req, res) => {
  const user = currentUser(req);
  const input = parseBody(ImportTrackUrlInput, req.body);
  const track = await importTrackFromUrl(user.id, () => directDownloadUrl(input.url), { fallbackTitle: '가져온 곡' });
  const body: TrackResponse = { track: toTrackDto(track) };
  res.status(201).json(body);
});

tracksRouter.post('/lookup-link', async (req, res) => {
  const input = parseBody(LookupTrackLinkInput, req.body);
  try {
    res.json(await lookupMusicLink(input.url));
  } catch (e) {
    if (e instanceof LinkInfoError) throw new HttpError(400, 'LINK_LOOKUP_FAILED', e.message, 'url');
    throw e;
  }
});

tracksRouter.get('/:id/stream', async (req, res) => {
  const user = currentUser(req);
  const track = await findOwnedTrack(user.id, req.params.id);
  await storage.sendFile(res, track.storageKey, { contentType: track.mimeType });
});

tracksRouter.patch('/:id', async (req, res) => {
  const user = currentUser(req);
  const track = await findOwnedTrack(user.id, req.params.id);
  const input = parseBody(UpdateTrackInput, req.body);
  // 원본 음원의 이름만 바꾼다. 프로젝트 곡이 따로 정한 displayTitle 은 그대로 둔다
  const updated = await prisma.track.update({ where: { id: track.id }, data: {
      title: input.title,
      artist: input.artist,
      ...(input.rights !== undefined && { rights: input.rights }),
      ...(input.sourceUrl !== undefined && { sourceUrl: input.sourceUrl }),
      ...(input.credit !== undefined && { credit: input.credit })
    }
  });
  const body: TrackResponse = { track: toTrackDto(updated) };
  res.json(body);
});

tracksRouter.delete('/:id', async (req, res) => {
  const user = currentUser(req);
  const track = await findOwnedTrack(user.id, req.params.id);
  // 휴지통으로 (살아 있는 프로젝트가 쓰는 중이면 409). 파일은 영구 삭제할 때 지운다
  try {
    await trashTrack(prisma, user.id, track.id);
  } catch (e) {
    throw toHttpError(e, 'tracks');
  }
  res.status(204).end();
});
