// 배경 이미지·영상(assets) 타입과 입력 검증

import { z } from 'zod';

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 20MB
/** 가로·세로 최대 픽셀. 이보다 크면 브라우저 미리보기가 느려지고 메모리를 많이 쓴다 */
export const MAX_IMAGE_SIDE = 8000;
export const MIN_IMAGE_SIDE = 16;

export const ACCEPTED_IMAGES = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp']
} as const;
export type AcceptedImageMime = keyof typeof ACCEPTED_IMAGES;
export const ACCEPTED_IMAGE_MIMES = Object.keys(ACCEPTED_IMAGES) as AcceptedImageMime[];
export const IMAGE_ACCEPT_ATTR = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp';

/** 배경 영상: 짧은 반복 클립용. 올리면 서버가 H.264 MP4(소리·메타데이터 없음)로 바꿔 저장한다 */
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024; // 200MB
export const MAX_VIDEO_SECONDS = 120;
export const ACCEPTED_VIDEOS = {
  'video/mp4': ['.mp4'],
  'video/quicktime': ['.mov'],
  'video/webm': ['.webm']
} as const;
export type AcceptedVideoMime = keyof typeof ACCEPTED_VIDEOS;
export const ACCEPTED_VIDEO_MIMES = Object.keys(ACCEPTED_VIDEOS) as AcceptedVideoMime[];
export const VIDEO_ACCEPT_ATTR = '.mp4,.mov,.webm,video/mp4,video/quicktime,video/webm';
/** 영상의 첫 화면 그림(JPEG)이 저장되는 키. 영상을 지울 때 함께 지운다 */
export const videoPosterKey = (videoKey: string) => `${videoKey}.poster.jpg`;
export const isVideoMime = (m: string): m is AcceptedVideoMime => (ACCEPTED_VIDEO_MIMES as string[]).includes(m);

export const RequestAssetUploadInput = z.object({
  filename: z.string().trim().min(1).max(255),
  mimeType: z.enum([...ACCEPTED_IMAGE_MIMES, ...ACCEPTED_VIDEO_MIMES] as [AcceptedImageMime | AcceptedVideoMime, ...(AcceptedImageMime | AcceptedVideoMime)[]], {
    error: 'JPG·PNG·WebP 이미지나 MP4·MOV·WebM 영상만 올릴 수 있어요.'
  }),
  sizeBytes: z.number().int().positive({ error: '빈 파일은 올릴 수 없어요.' })
}).superRefine((v, ctx) => {
  const max = isVideoMime(v.mimeType) ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (v.sizeBytes > max) {
    ctx.addIssue({ code: 'custom', path: ['sizeBytes'], message: `${isVideoMime(v.mimeType) ? '영상' : '이미지'}이 너무 커요. 최대 ${max / 1024 / 1024}MB 예요.` });
  }
});
export type RequestAssetUploadInput = z.input<typeof RequestAssetUploadInput>;

export const CompleteAssetUploadInput = z.object({
  key: z.string().min(1).max(500)
});
export type CompleteAssetUploadInput = z.input<typeof CompleteAssetUploadInput>;

export interface AssetDto {
  id: string;
  type: 'IMAGE' | 'VIDEO';
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  /** 브라우저에서 불러올 주소 (로그인한 본인만) */
  url: string;
  /** 영상: 첫 화면 그림 (목록·썸네일용). 이미지는 url 과 같다 */
  posterUrl: string;
  createdAt: string;
}

export interface AssetResponse {
  asset: AssetDto;
}
export interface AssetListResponse {
  assets: AssetDto[];
}

/** 렌더 스냅샷에 들어가는 배경 원본 */
export interface RenderBackgroundSource {
  storageKey: string;
  mimeType: string;
}
