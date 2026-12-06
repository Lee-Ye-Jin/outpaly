// 가사 도구
//   POST /api/lyrics/pronounce  { texts } → { pronunciations } 일본어 줄의 한글 발음 (일본어가 없는 줄은 빈 문자열)

import { Router } from 'express';
import { PronounceLyricsInput, type PronounceLyricsResponse } from '@outpaly/shared';
import { parseBody } from '../../lib/validate.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { japaneseToHangul } from './pronounce.ts';

export const lyricsRouter = Router();
lyricsRouter.use(requireAuth);

lyricsRouter.post('/pronounce', async (req, res) => {
  const { texts } = parseBody(PronounceLyricsInput, req.body);
  const pronunciations: string[] = [];
  for (const t of texts) pronunciations.push(await japaneseToHangul(t));
  const body: PronounceLyricsResponse = { pronunciations };
  res.json(body);
});
