-- CreateEnum
CREATE TYPE "TrackRights" AS ENUM ('UNKNOWN', 'OWN', 'LICENSED', 'CC0', 'CC_BY', 'CC_BY_SA', 'CC_BY_NC');

-- AlterTable
ALTER TABLE "tracks" ADD COLUMN     "credit" TEXT,
ADD COLUMN     "rights" "TrackRights" NOT NULL DEFAULT 'UNKNOWN',
ADD COLUMN     "source_url" TEXT;
