import { createDefaultSettings, type ProjectDoc, type ProjectTrackDoc } from '@outpaly/shared';

const track = (i: number, title: string, artist: string, dur: number): ProjectTrackDoc => ({
  id: `sample-${i}`,
  trackId: `sample-t${i}`,
  displayTitle: title,
  displayArtist: artist,
  sourceDuration: dur,
  trimStart: 0,
  trimEnd: null,
  gain: 0,
  gapAfter: 0,
  background: null
});

// 랜딩 페이지 샘플: 이미지 없이 색만으로 그린다 (로그인 전이라 업로드한 파일이 없다)
const playlist = createDefaultSettings('Late Night Lo-fi');
playlist.titleLayer.subtitle = '공부할 때 틀어두는 플레이리스트';
playlist.background.color = '#3A2E2A';
export const PLAYLIST_SAMPLE: ProjectDoc = {
  ...playlist,
  title: 'Late Night Lo-fi',
  tracks: [track(0, 'Morning Static', 'Sample Artist', 214), track(1, 'Window Seat', 'Sample Artist', 187), track(2, '비 오는 오후', 'Sample Artist', 242), track(3, 'Paper Lanterns', 'Sample Artist', 201)]
};

/** 가사 샘플은 이 길이(초)를 돌며 반복 재생한다 */
export const LYRICS_SAMPLE_DURATION = 20;
const lyrics = createDefaultSettings('밤하늘', 'lyrics');
lyrics.background.color = '#1F2A44';
lyrics.lyricsLayer.lines = [
  { time: 1, text: '真面目に生きてきたんだ', pronunciation: '마지메니 이키테키탄다', translation: '성실하게 살아왔어요' },
  { time: 5, text: '夜空を見上げて', pronunciation: '요조라오 미아게테', translation: '밤하늘을 올려다보며' },
  { time: 9, text: '小さな星に願いをかけた', pronunciation: '치이사나 호시니 네가이오 카케타', translation: '작은 별에 소원을 빌었어요' },
  { time: 13, text: 'また明日も歩いていこう', pronunciation: '마타 아시타모 아루이테이코', translation: '내일도 또 걸어가요' }
];
export const LYRICS_SAMPLE: ProjectDoc = { ...lyrics, title: '밤하늘', tracks: [track(0, '밤하늘', 'Sample Artist', LYRICS_SAMPLE_DURATION)] };
