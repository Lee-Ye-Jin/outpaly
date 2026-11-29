// 휴지통 · 저장 용량

/** 휴지통 보관 기간. 지나면 Worker 가 영구 삭제한다 */
export const TRASH_RETENTION_DAYS = 30;
/** 기본 저장 용량 (사용자별로 users.storage_quota_bytes 로 바꿀 수 있다) */
export const DEFAULT_STORAGE_QUOTA_BYTES = 5 * 1024 * 1024 * 1024;

export const purgeAt = (deletedAt: Date) => new Date(deletedAt.getTime() + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000);

export type TrashKind = 'projects' | 'tracks' | 'assets';

export interface TrashItemBase {
  id: string;
  deletedAt: string;
  /** 이 시각에 자동으로 영구 삭제된다 */
  purgeAt: string;
  /** 영구 삭제하면 비워지는 용량 */
  sizeBytes: number;
}

export interface TrashProject extends TrashItemBase {
  title: string;
  trackCount: number;
}
export interface TrashTrack extends TrashItemBase {
  title: string;
  artist: string | null;
  duration: number;
}
export interface TrashAsset extends TrashItemBase {
  width: number;
  height: number;
  url: string;
}

export interface TrashResponse {
  projects: TrashProject[];
  tracks: TrashTrack[];
  assets: TrashAsset[];
}

export interface StorageUsage {
  /** 휴지통 포함 전체 사용량 */
  usedBytes: number;
  /** 그중 휴지통에 있는 것 */
  trashBytes: number;
  quotaBytes: number;
}

export interface StorageUsageResponse {
  storage: StorageUsage;
}

/** 휴지통 비우기 결과. 다른 곳에서 쓰는 중이라 못 지운 것은 skipped */
export interface EmptyTrashResponse {
  purged: number;
  skipped: number;
  storage: StorageUsage;
}

export function formatBytes(b: number): string {
  if (b < 1024 * 1024) return `${Math.max(0, Math.round(b / 1024))}KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)}MB`;
  return `${(b / 1024 / 1024 / 1024).toFixed(2)}GB`;
}
