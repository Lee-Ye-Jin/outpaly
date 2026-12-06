import type { ProjectTrack, Track } from '@prisma/client';
import { BackgroundSettings, type ProjectTrackDto, type TrackDto } from '@outpaly/shared';

export const toTrackDto = (t: Track): TrackDto => ({
  id: t.id,
  title: t.title,
  artist: t.artist,
  duration: t.duration,
  mimeType: t.mimeType,
  sizeBytes: Number(t.sizeBytes),
  createdAt: t.createdAt.toISOString(),
  rights: t.rights,
  sourceUrl: t.sourceUrl,
  credit: t.credit
});

export const toProjectTrackDto = (pt: ProjectTrack & { track: Track }): ProjectTrackDto => ({
  id: pt.id,
  trackId: pt.trackId,
  sortOrder: pt.sortOrder,
  displayTitle: pt.displayTitle,
  displayArtist: pt.displayArtist,
  trimStart: pt.trimStart,
  trimEnd: pt.trimEnd,
  gain: pt.gain,
  gapAfter: pt.gapAfter,
  // 형식이 깨진 값은 "곡 배경 없음"으로 (편집기가 열리지 않는 것보다 낫다)
  background: pt.background == null ? null : (BackgroundSettings.safeParse(pt.background).data ?? null),
  track: toTrackDto(pt.track)
});
