// 가사 도구
//   POST /api/lyrics/pronounce  { texts, lang? } → { pronunciations, lang } 가사 줄의 한글 발음
//     일본어(pronounce.ts, 형태소 분석) · 중국어(pronounce-zh.ts, 병음 → 외래어 표기법). 그 언어가 없는 줄은 빈 문자열

import { Router } from 'express';
import { PronounceLyricsInput, type PronounceLang, type PronounceLyricsResponse } from '@outpaly/shared';
import { parseBody } from '../../lib/validate.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { japaneseToHangul } from './pronounce.ts';
import { chineseToHangul, hasChinese } from './pronounce-zh.ts';

export const lyricsRouter = Router();
lyricsRouter.use(requireAuth);

const KANA = /[぀-ヿｦ-ﾟ]/;

/** 가사 전체로 언어를 고른다: 가나가 한 줄이라도 있으면 일본어(한자만 있는 줄도 일본어로 읽는다), 한자만 있으면 중국어 */
export function detectLyricsLang(texts: readonly string[]): PronounceLang | null {
  if (texts.some((t) => KANA.test(t))) return 'ja';
  if (texts.some((t) => hasChinese(t))) return 'zh';
  return null;
}

lyricsRouter.post('/pronounce', async (req, res) => {
  const input = parseBody(PronounceLyricsInput, req.body);
  const lang = input.lang === 'auto' ? detectLyricsLang(input.texts) : input.lang;
  const pronunciations: string[] = [];
  for (const t of input.texts) {
    pronunciations.push(lang === 'ja' ? await japaneseToHangul(t) : lang === 'zh' ? chineseToHangul(t) : '');
  }
  const body: PronounceLyricsResponse = { pronunciations, lang };
  res.json(body);
});
