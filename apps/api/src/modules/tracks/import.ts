// 서버가 링크에서 음원을 내려받아 내 음악에 등록한다 (링크로 가져오기 · 무료 음원 라이브러리 공용).
// 업로드와 같은 검사(실제 내용으로 형식·길이·태그), 저장 공간 한도, 사용자당 동시에 하나만.

import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Prisma, Track } from '@prisma/client';
import { ACCEPTED_AUDIO, MAX_TRACK_BYTES, titleFromFilename } from '@outpaly/shared';
import { prisma } from '../../lib/prisma.ts';
import { assertQuota } from '../../lib/quota.ts';
import { storage, trackKeyPrefix } from '../../lib/storage/index.ts';
import { HttpError } from '../../middleware/error.ts';
import { analyzeAudio, UnsupportedAudioError } from './audio.ts';
import { downloadToFile, UrlImportError } from './url-import.ts';

/** 사용자당 동시에 하나만 (서버가 대신 내려받는 일이라 여러 개를 한꺼번에 걸지 못하게) */
const importing = new Set<string>();

export interface ImportOptions {
  /** 태그·파일 이름에 제목이 없을 때 */
  fallbackTitle: string;
  /** 태그보다 우선하는 값과 권리·출처 정보 (라이브러리 곡) */
  override?: Pick<Prisma.TrackUncheckedCreateInput, 'title' | 'artist' | 'rights' | 'sourceUrl' | 'credit'>;
  /** 오류를 붙일 입력 칸 이름 */
  field?: string;
}

export async function importTrackFromUrl(userId: string, makeUrl: () => URL, opts: ImportOptions): Promise<Track> {
  const field = opts.field ?? 'url';
  if (importing.has(userId)) throw new HttpError(409, 'IMPORT_IN_PROGRESS', '이미 다른 곡을 가져오고 있어요. 끝난 뒤 다시 시도해 주세요.');
  importing.add(userId);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'outpaly-import-'));
  try {
    const file = path.join(dir, 'download');
    let got;
    try {
      got = await downloadToFile(makeUrl(), file, { maxBytes: MAX_TRACK_BYTES });
    } catch (e) {
      if (e instanceof UrlImportError) throw new HttpError(400, 'IMPORT_FAILED', e.message, field);
      throw e;
    }
    await assertQuota(userId, got.size);
    let info;
    try {
      info = await analyzeAudio(file);
    } catch (e) {
      if (e instanceof UnsupportedAudioError) throw new HttpError(400, 'UNSUPPORTED_AUDIO', e.message, field);
      throw e;
    }
    const key = `${trackKeyPrefix(userId)}${randomUUID()}${ACCEPTED_AUDIO[info.mimeType][0]}`;
    await storage.putFile(file, key, info.mimeType);
    return await prisma.track.create({
      data: {
        userId,
        title: info.title ?? titleFromFilename(got.filename ?? opts.fallbackTitle),
        artist: info.artist,
        ...opts.override,
        storageKey: key,
        mimeType: info.mimeType,
        sizeBytes: BigInt(got.size),
        duration: info.duration
      }
    });
  } finally {
    importing.delete(userId);
    await fs.rm(dir, { recursive: true, force: true });
  }
}
