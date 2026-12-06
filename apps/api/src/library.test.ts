// 무료 음원 라이브러리 (Jamendo). 실제 네트워크 대신 가짜 응답으로 확인한다

import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { libraryCredit, libraryTrackForImport, licenseFromUrl, searchLibrary } from './modules/library/jamendo.ts';
import { signedInAgent } from '../test/helpers.ts';

const app = createApp();
const saved = process.env.JAMENDO_CLIENT_ID;
afterEach(() => {
  if (saved === undefined) delete process.env.JAMENDO_CLIENT_ID;
  else process.env.JAMENDO_CLIENT_ID = saved;
});

const song = (over: Record<string, unknown> = {}) => ({
  id: '1532771',
  name: 'Night Drive',
  duration: 184,
  artist_name: 'Some Artist',
  image: 'https://usercontent.jamendo.com?type=album&id=1',
  audio: 'https://prod-1.storage.jamendo.com/?trackid=1532771&format=mp31',
  audiodownload: 'https://prod-1.storage.jamendo.com/download/track/1532771/mp32/',
  audiodownload_allowed: true,
  license_ccurl: 'http://creativecommons.org/licenses/by-sa/3.0/',
  shareurl: 'https://www.jamendo.com/track/1532771',
  ...over
});
const fakeFetch = (results: unknown[], calls: string[] = [], next = '') =>
  (async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify({ headers: { status: 'success', code: 0, next }, results }), { status: 200 });
  }) as unknown as typeof fetch;

describe('라이선스 해석', () => {
  it('CC 주소를 권리 값으로, 변형 금지(ND)는 제외', () => {
    expect(licenseFromUrl('http://creativecommons.org/licenses/by/4.0/')).toEqual({ rights: 'CC_BY', name: 'CC BY 4.0' });
    expect(licenseFromUrl('http://creativecommons.org/licenses/by-sa/3.0/')).toEqual({ rights: 'CC_BY_SA', name: 'CC BY-SA 3.0' });
    expect(licenseFromUrl('http://creativecommons.org/licenses/by-nc-sa/3.0/')?.rights).toBe('CC_BY_NC');
    expect(licenseFromUrl('http://creativecommons.org/licenses/by-nd/3.0/')).toBeNull();
    expect(licenseFromUrl('http://creativecommons.org/licenses/by-nc-nd/3.0/')).toBeNull();
    expect(licenseFromUrl('https://creativecommons.org/publicdomain/zero/1.0/')?.rights).toBe('CC0');
    expect(licenseFromUrl('')).toBeNull();
  });
});

describe('검색', () => {
  it('키가 없으면 503 (외부 요청 없이)', async () => {
    delete process.env.JAMENDO_CLIENT_ID;
    const { agent } = await signedInAgent(app);
    const res = await agent.get('/api/library/search?q=piano');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('LIBRARY_NOT_CONFIGURED');
  });

  it('다운로드 허용·변형 허용 곡만 돌려주고, 키는 서버에서만 쓴다', async () => {
    process.env.JAMENDO_CLIENT_ID = 'test-client';
    const calls: string[] = [];
    const r = await searchLibrary(
      'piano',
      2,
      fakeFetch(
        [
          song(),
          song({ id: '2', license_ccurl: 'http://creativecommons.org/licenses/by-nd/3.0/' }),
          song({ id: '3', audiodownload_allowed: false }),
          song({ id: '4', audio: 'http://insecure.example/a.mp3' })
        ],
        calls,
        'https://api.jamendo.com/next'
      )
    );
    expect(r.hasMore).toBe(true);
    expect(r.tracks.map((t) => t.id)).toEqual(['1532771']);
    expect(r.tracks[0]).toMatchObject({ title: 'Night Drive', artist: 'Some Artist', rights: 'CC_BY_SA', licenseName: 'CC BY-SA 3.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/' });
    const u = new URL(calls[0]!);
    expect(u.origin + u.pathname).toBe('https://api.jamendo.com/v3.0/tracks/');
    expect(u.searchParams.get('search')).toBe('piano');
    expect(u.searchParams.get('offset')).toBe('20');
    expect(u.searchParams.get('client_id')).toBe('test-client');
    expect(libraryCredit(r.tracks[0]!)).toBe('"Night Drive" by Some Artist (Jamendo) — CC BY-SA 3.0: https://creativecommons.org/licenses/by-sa/3.0/');
  });

  it('가져오기: 서버가 다시 조회한 Jamendo 다운로드 주소만 쓴다', async () => {
    process.env.JAMENDO_CLIENT_ID = 'test-client';
    const ok = await libraryTrackForImport('1532771', fakeFetch([song()]));
    expect(ok.download.hostname).toBe('prod-1.storage.jamendo.com');
    await expect(libraryTrackForImport('1', fakeFetch([song({ audiodownload: 'https://evil.example/x.mp3' })]))).rejects.toThrow(/올바르지/);
    await expect(libraryTrackForImport('1', fakeFetch([song({ license_ccurl: 'http://creativecommons.org/licenses/by-nd/4.0/' })]))).rejects.toThrow(/가져올 수 없는/);
    await expect(libraryTrackForImport('1', fakeFetch([]))).rejects.toThrow(/가져올 수 없는/);
  });

  it('곡 id 형식이 틀리면 400', async () => {
    const { agent } = await signedInAgent(app);
    expect((await agent.post('/api/library/import').send({ id: '../etc' })).status).toBe(400);
  });
});
