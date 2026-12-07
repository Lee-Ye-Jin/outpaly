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

describe('중국어 → 한글 (외래어 표기법)', () => {
  it('병음 음절을 표기법대로 바꾼다', async () => {
    const { pinyinSyllableToHangul: p } = await import('./modules/lyrics/pronounce-zh.ts');
    const table: Record<string, string> = {
      wo: '워', ai: '아이', yue: '웨', liang: '량', zhong: '중', guo: '궈', xie: '셰', xue: '쉐', qu: '취', shi: '스', ri: '르', si: '쓰',
      zi: '쯔', ci: '츠', jiu: '주', jian: '젠', xiang: '샹', dui: '두이', wei: '웨이', wen: '원', yuan: '위안', quan: '취안', lv: '뤼', er: '얼',
      dou: '더우', tian: '톈', bie: '볘', shuang: '솽', weng: '웡', yong: '융'
    };
    for (const [py, hangul] of Object.entries(table)) expect(p(py), py).toBe(hangul);
  });

  it('문장: 다음자는 낱말에 맞게, 문장부호는 빼고, 영어는 그대로', async () => {
    const { chineseToHangul } = await import('./modules/lyrics/pronounce-zh.ts');
    expect(chineseToHangul('我爱你，月亮代表我的心')).toBe('워 아이 니 웨 량 다이 뱌오 워 더 신');
    expect(chineseToHangul('银行')).toBe('인 항');
    expect(chineseToHangul('长城')).toBe('창 청');
    expect(chineseToHangul('Hello 你好')).toBe('Hello 니 하오');
    expect(chineseToHangul('Hello')).toBe('');
  });

  it('언어 자동 판별: 가나가 있으면 일본어, 한자만 있으면 중국어', async () => {
    const { createApp } = await import('./app.ts');
    const { signedInAgent } = await import('../test/helpers.ts');
    const { detectLyricsLang } = await import('./modules/lyrics/lyrics.routes.ts');
    expect(detectLyricsLang(['東京', '君が好き'])).toBe('ja');
    expect(detectLyricsLang(['我爱你', 'Hello'])).toBe('zh');
    expect(detectLyricsLang(['Hello', '안녕'])).toBeNull();

    const { agent } = await signedInAgent(createApp());
    const zh = await agent.post('/api/lyrics/pronounce').send({ texts: ['我爱你', 'la la la'] }).expect(200);
    expect(zh.body).toEqual({ pronunciations: ['워 아이 니', ''], lang: 'zh' });
    // 한자만 있는 일본어 줄: 다른 줄에 가나가 있으면 일본어로 읽는다
    const ja = await agent.post('/api/lyrics/pronounce').send({ texts: ['東京', '君が好き'] }).expect(200);
    expect(ja.body.lang).toBe('ja');
    expect(ja.body.pronunciations[0]).toBe('토쿄');
    // 직접 고르면 그 언어로
    const forced = await agent.post('/api/lyrics/pronounce').send({ texts: ['東京'], lang: 'zh' }).expect(200);
    expect(forced.body).toEqual({ pronunciations: ['둥 징'], lang: 'zh' });
  }, 30_000);
});
