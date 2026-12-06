-- AlterTable
ALTER TABLE "users" ADD COLUMN     "upload_consent_at" TIMESTAMP(3),
ADD COLUMN     "upload_consent_version" INTEGER;
