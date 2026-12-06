// 음원 사용 권리·원곡 링크·출처 표시

import { describe, expect, it } from 'vitest';
import { creditsText, rightsWarnings, type TrackDto } from '@outpaly/shared';
import { createApp } from './app.ts';
import { lookupMusicLink, parseMusicLink, splitYoutubeTitle } from './modules/tracks/link-info.ts';
import { MP3_2S, signedInAgent, uploadTrack } from '../test/helpers.ts';

const app = createApp();

describe('원곡 링크 읽기', () => {
  it('유튜브·스포티파이 링크만 받아 정리한다', () => {
    expect(parseMusicLink('https://youtu.be/dQw4w9WgXcQ?si=abc')).toEqual({ provider: 'youtube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
    expect(parseMusicLink('https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=x').url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(parseMusicLink('https://music.youtube.com/watch?v=dQw4w9WgXcQ').provider).toBe('youtube');
    expect(parseMusicLink('https://open.spotify.com/intl-ko/track/4uLU6hMCjMI75M1A2tKUQC?si=1')).toEqual({
      provider: 'spotify',
      url: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC'
    });
    expect(() => parseMusicLink('https://www.melon.com/song/detail.htm?songId=1')).toThrow(/유튜브/);
    expect(() => parseMusicLink('http://127.0.0.1/watch?v=dQw4w9WgXcQ')).toThrow();
    expect(() => parseMusicLink('not a link')).toThrow(/형식/);
  });

  it('유튜브 제목에서 가수·제목을 나눈다', () => {
    expect(splitYoutubeTitle('IU - Blueming (Official MV)', 'Kakao')).toEqual({ artist: 'IU', title: 'Blueming' });
    expect(splitYoutubeTitle('밤편지', '아이유 - Topic')).toEqual({ artist: '아이유', title: '밤편지' });
    expect(splitYoutubeTitle('Song [Lyrics]', 'ArtistVEVO')).toEqual({ artist: 'Artist', title: 'Song' });
  });

  it('oEmbed 로 제목·채널만 읽고, 고정된 주소에만 요청한다', async () => {
    const calls: string[] = [];
    const fake = (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ title: 'IU - Blueming (Official MV)', author_name: 'Kakao' }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await lookupMusicLink('https://youtu.be/dQw4w9WgXcQ', fake);
    expect(r).toEqual({ provider: 'youtube', sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Blueming', artist: 'IU' });
    expect(calls[0]).toMatch(/^https:\/\/www\.youtube\.com\/oembed\?/);

    const gone = (async () => new Response('', { status: 404 })) as unknown as typeof fetch;
    await expect(lookupMusicLink('https://youtu.be/dQw4w9WgXcQ', gone)).rejects.toThrow(/공개되지 않았거나/);
  });

  it('지원하지 않는 링크는 400 (외부 요청 없이)', async () => {
    const { agent } = await signedInAgent(app);
    const res = await agent.post('/api/tracks/lookup-link').send({ url: 'https://example.com/a.mp3' });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/유튜브/);
  });
});

describe('사용 권리 기록', () => {
  it('곡에 권리·원곡 링크·출처 표시를 저장하고, 보내지 않은 값은 그대로 둔다', async () => {
    const { agent } = await signedInAgent(app);
    const track = (await uploadTrack(agent, MP3_2S, 'audio/mpeg', 'a.mp3')).body.track as TrackDto;
    expect(track).toMatchObject({ rights: 'UNKNOWN', sourceUrl: null, credit: null });

    const saved = await agent
      .patch(`/api/tracks/${track.id}`)
      .send({ title: '곡', artist: '가수', rights: 'CC_BY', sourceUrl: 'https://example.com/song', credit: 'Music by 가수' })
      .expect(200);
    expect(saved.body.track).toMatchObject({ rights: 'CC_BY', sourceUrl: 'https://example.com/song', credit: 'Music by 가수' });

    // 이름만 바꿔도 권리 정보는 남는다
    const renamed = await agent.patch(`/api/tracks/${track.id}`).send({ title: '새 이름', artist: null }).expect(200);
    expect(renamed.body.track).toMatchObject({ title: '새 이름', rights: 'CC_BY', credit: 'Music by 가수' });

    const bad = await agent.patch(`/api/tracks/${track.id}`).send({ title: '곡', artist: null, sourceUrl: 'javascript:alert(1)' });
    expect(bad.status).toBe(400);
    const badRights = await agent.patch(`/api/tracks/${track.id}`).send({ title: '곡', artist: null, rights: 'STOLEN' });
    expect(badRights.status).toBe(400);
  });

  it('경고 수와 유튜브 설명란 출처 표시를 만든다', () => {
    const base = { sourceUrl: null, credit: null };
    const tracks = [
      { ...base, title: 'A', artist: 'X', rights: 'UNKNOWN' as const },
      { ...base, title: 'B', artist: 'Y', rights: 'CC_BY' as const, sourceUrl: 'https://example.com/b' },
      { ...base, title: 'C', artist: null, rights: 'CC_BY_NC' as const, credit: 'Music by Z' },
      { ...base, title: 'D', artist: 'W', rights: 'OWN' as const },
      { ...base, title: 'B', artist: 'Y', rights: 'CC_BY' as const, sourceUrl: 'https://example.com/b' }
    ];
    expect(rightsWarnings(tracks)).toEqual({ unknown: 1, nonCommercial: 1 });
    expect(creditsText(tracks)).toBe(
      '♪ B - Y\nLicense: CC BY 4.0\nSource: https://example.com/b\n\n♪ C\nMusic by Z\nLicense: CC BY-NC 4.0'
    );
    expect(creditsText([{ ...base, title: 'D', artist: null, rights: 'OWN' }])).toBe('');
  });
});
