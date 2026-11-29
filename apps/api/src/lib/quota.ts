import { formatBytes } from '@outpaly/shared';
import { checkQuota } from '@outpaly/trash';
import { HttpError } from '../middleware/error.ts';
import { prisma } from './prisma.ts';

/** 저장 용량이 모자라면 413. 업로드 주소를 줄 때(신고한 크기)와 등록할 때(실제 크기) 두 번 확인한다 */
export async function assertQuota(userId: string, addBytes: number) {
  const r = await checkQuota(prisma, userId, addBytes);
  if (r.ok) return;
  const { usedBytes, quotaBytes, trashBytes } = r.usage;
  const trash = trashBytes > 0 ? ` 휴지통에 ${formatBytes(trashBytes)}가 있어요.` : '';
  throw new HttpError(
    413,
    'QUOTA_EXCEEDED',
    `저장 공간이 부족해요 (${formatBytes(usedBytes)} / ${formatBytes(quotaBytes)} 사용 중).${trash} 휴지통을 비우거나 쓰지 않는 파일을 지워 주세요.`
  );
}
