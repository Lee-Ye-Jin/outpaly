import type { ImportLibraryTrackInput, LibrarySearchResponse, TrackResponse } from '@outpaly/shared';
import { request } from './api.ts';

export const libraryApi = {
  search: ({ q, page }: { q: string; page: number }, signal?: AbortSignal) => {
    const params = new URLSearchParams({ q, page: String(page) });
    return request<LibrarySearchResponse>(`/api/library/search?${params.toString()}`, { signal });
  },
  import: (body: ImportLibraryTrackInput) => request<TrackResponse>('/api/library/import', { method: 'POST', body })
};
