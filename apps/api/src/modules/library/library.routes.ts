// 무료 음원 라이브러리 API (jamendo.ts)
//   GET  /search?q=&page= → CC 라이선스 곡 검색 (다운로드 허용·변형 허용 곡만)
//   POST /import {id}     → 내 음악에 추가 (권리·원곡 링크·출처 표시 문구를 함께 기록)

import { Router } from 'express';
import { ImportLibraryTrackInput, LibrarySearchInput, type LibrarySearchResponse, type TrackResponse } from '@outpaly/shared';
import { parseBody } from '../../lib/validate.ts';
import { HttpError } from '../../middleware/error.ts';
import { currentUser, requireAuth } from '../../middleware/auth.ts';
import { toTrackDto } from '../tracks/dto.ts';
import { importTrackFromUrl } from '../tracks/import.ts';
import { LibraryError, libraryCredit, libraryTrackForImport, searchLibrary } from './jamendo.ts';

export const libraryRouter = Router();
libraryRouter.use(requireAuth);

const toHttp = (e: unknown) => (e instanceof LibraryError ? new HttpError(e.status, e.code, e.message) : e);

libraryRouter.get('/search', async (req, res) => {
  const input = parseBody(LibrarySearchInput, req.query);
  try {
    const body: LibrarySearchResponse = await searchLibrary(input.q, input.page);
    res.json(body);
  } catch (e) {
    throw toHttp(e);
  }
});

libraryRouter.post('/import', async (req, res) => {
  const user = currentUser(req);
  const input = parseBody(ImportLibraryTrackInput, req.body);
  let found;
  try {
    found = await libraryTrackForImport(input.id);
  } catch (e) {
    throw toHttp(e);
  }
  const { track: lib, download } = found;
  const track = await importTrackFromUrl(user.id, () => download, {
    fallbackTitle: lib.title,
    field: 'id',
    override: { title: lib.title, artist: lib.artist, rights: lib.rights, sourceUrl: lib.shareUrl, credit: libraryCredit(lib) }
  });
  const body: TrackResponse = { track: toTrackDto(track) };
  res.status(201).json(body);
});
