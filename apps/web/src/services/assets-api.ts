import { ACCEPTED_IMAGES, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, isVideoMime, type AcceptedImageMime, type AcceptedVideoMime, type AssetDto, type AssetListResponse, type AssetResponse, type UploadTarget } from '@outpaly/shared';
import { request } from './api.ts';
import { putFile } from './tracks-api.ts';

export const assetsApi = {
  list: (signal?: AbortSignal) => request<AssetListResponse>('/api/assets', { signal }),
  remove: (id: string) => request<void>(`/api/assets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  fileUrl: (id: string) => `/api/assets/${encodeURIComponent(id)}/file`,
  posterUrl: (id: string) => `/api/assets/${encodeURIComponent(id)}/poster`
};

export function detectImageMime(file: File): AcceptedImageMime | null {
  if (file.type in ACCEPTED_IMAGES) return file.type as AcceptedImageMime;
  const ext = file.name.toLowerCase().match(/\.[^.]+$/)?.[0];
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return null;
}

/** 이미지 업로드 3단계 (주소 발급 → PUT → 서버 검사). 실패하면 Error(message) */
export async function uploadImage(file: File, onProgress: (r: number) => void): Promise<AssetDto> {
  const mimeType = detectImageMime(file);
  if (!mimeType) throw new Error('JPG, PNG, WebP 이미지만 올릴 수 있어요.');
  if (file.size > MAX_IMAGE_BYTES) throw new Error(`이미지가 너무 커요. 최대 ${MAX_IMAGE_BYTES / 1024 / 1024}MB 예요.`);
  const target = await request<UploadTarget>('/api/assets/upload-url', {
    method: 'POST',
    body: { filename: file.name, mimeType, sizeBytes: file.size }
  });
  await putFile(target, file, onProgress);
  const { asset } = await request<AssetResponse>('/api/assets/complete', { method: 'POST', body: { key: target.key } });
  return asset;
}

export function detectVideoMime(file: File): AcceptedVideoMime | null {
  if (isVideoMime(file.type)) return file.type;
  const ext = file.name.toLowerCase().match(/\.[^.]+$/)?.[0];
  if (ext === '.mp4' || ext === '.m4v') return 'video/mp4';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.webm') return 'video/webm';
  return null;
}

/**
 * 배경 영상 업로드. 올린 뒤 서버가 H.264 MP4 로 다시 만드는 동안(길면 수십 초) onConverting 이 불린다.
 * 실패하면 Error(message)
 */
export async function uploadVideo(file: File, onProgress: (r: number) => void, onConverting?: () => void): Promise<AssetDto> {
  const mimeType = detectVideoMime(file);
  if (!mimeType) throw new Error('MP4·MOV·WebM 영상만 올릴 수 있어요.');
  if (file.size > MAX_VIDEO_BYTES) throw new Error(`영상이 너무 커요. 최대 ${MAX_VIDEO_BYTES / 1024 / 1024}MB 예요.`);
  const target = await request<UploadTarget>('/api/assets/upload-url', {
    method: 'POST',
    body: { filename: file.name, mimeType, sizeBytes: file.size }
  });
  await putFile(target, file, onProgress);
  onConverting?.();
  const { asset } = await request<AssetResponse>('/api/assets/complete', { method: 'POST', body: { key: target.key } });
  return asset;
}
