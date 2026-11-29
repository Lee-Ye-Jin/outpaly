import type { EmptyTrashResponse, StorageUsageResponse, TrashKind, TrashResponse } from '@outpaly/shared';
import { request } from './api.ts';

export const trashApi = {
  list: (signal?: AbortSignal) => request<TrashResponse>('/api/trash', { signal }),
  restore: (kind: TrashKind, id: string) => request<void>(`/api/trash/${kind}/${encodeURIComponent(id)}/restore`, { method: 'POST' }),
  purge: (kind: TrashKind, id: string) => request<void>(`/api/trash/${kind}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  empty: () => request<EmptyTrashResponse>('/api/trash', { method: 'DELETE' }),
  usage: (signal?: AbortSignal) => request<StorageUsageResponse>('/api/usage', { signal })
};
