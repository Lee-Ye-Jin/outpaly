// 가사 발음 자동 생성 (일본어 → 한글)

import { describe, expect, it } from 'vitest';
import { japaneseToHangul, kanaToHangul } from './modules/lyrics/pronounce.ts';

describe('가나 → 한글', () => {
  it('기본·요음·받침·장음·작은 모음', () => {
    expect(kanaToHangul('こころ')).toBe('코코로');
    expect(kanaToHangul('きみがこいしい')).toBe('키미가코이시이');
    expect(kanaToHangul('しゃしんちゅう')).toBe('샤신츄우');
    expect(kanaToHangul('きって')).toBe('킷테');
    expect(kanaToHangul('トーキョー')).toBe('토쿄');
    expect(kanaToHangul('ティー パーティー')).toBe('티 파티');
    expect(kanaToHangul('ファン ウィンドウ')).toBe('환 윈도우');
    expect(kanaToHangul('Love ラブ')).toBe('Love 라부');
  });
});

describe('일본어 가사 → 한글 발음', () => {
  it('한자를 읽고, 조사는 소리 나는 대로, 말 덩어리마다 띄운다', async () => {
    expect(await japaneseToHangul('真面目に見つめた 君が恋しい')).toBe('마지메니 미츠메타 키미가 코이시이');
    expect(await japaneseToHangul('私は君を待っている')).toBe('와타시와 키미오 맛테이루');
  }, 30_000);
  it('일본어가 없으면 빈 문자열', async () => {
    expect(await japaneseToHangul('Hello world')).toBe('');
    expect(await japaneseToHangul('안녕하세요')).toBe('');
  });
});

describe('POST /api/lyrics/pronounce', () => {
  it('줄마다 한글 발음 (일본어가 없는 줄은 빈 문자열), 로그인 필요', async () => {
    const { createApp } = await import('./app.ts');
    const { signedInAgent } = await import('../test/helpers.ts');
    const app = createApp();
    const { agent } = await signedInAgent(app);
    const res = await agent.post('/api/lyrics/pronounce').send({ texts: ['君が恋しい', 'Hello'] });
    expect(res.status).toBe(200);
    expect(res.body.pronunciations).toEqual(['키미가 코이시이', '']);
    const { default: request } = await import('supertest');
    expect((await request(app).post('/api/lyrics/pronounce').send({ texts: ['君'] })).status).toBe(401);
  }, 30_000);
});
