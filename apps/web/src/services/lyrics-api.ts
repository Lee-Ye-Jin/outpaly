import type { PronounceLyricsInput, PronounceLyricsResponse } from '@outpaly/shared';
import { request } from './api.ts';

export const lyricsApi = {
  /** 일본어 가사 줄 → 한글 발음 (일본어가 없는 줄은 빈 문자열) */
  pronounce: (body: PronounceLyricsInput) => request<PronounceLyricsResponse>('/api/lyrics/pronounce', { method: 'POST', body })
};
