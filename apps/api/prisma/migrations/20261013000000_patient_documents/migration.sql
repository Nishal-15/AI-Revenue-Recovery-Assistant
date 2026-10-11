-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "FileKind" ADD VALUE 'RADIOLOGY';
ALTER TYPE "FileKind" ADD VALUE 'CASE_SHEET';
ALTER TYPE "FileKind" ADD VALUE 'TREATMENT_RECORD';

-- AlterTable
ALTER TABLE "medical_files" ADD COLUMN     "archiveReason" TEXT,
ADD COLUMN     "archivedAt" TIMESTAMPTZ(3),
ADD COLUMN     "archivedById" TEXT,
ADD COLUMN     "releasedAt" TIMESTAMPTZ(3),
ADD COLUMN     "releasedById" TEXT,
ADD COLUMN     "uploadKey" TEXT,
ALTER COLUMN "visibleToPatient" SET DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "medical_files_uploadKey_key" ON "medical_files"("uploadKey");


-- Existing documents that were already visible to the patient count as released at upload time.
UPDATE "medical_files" SET "releasedAt" = "createdAt" WHERE "visibleToPatient" = true AND "releasedAt" IS NULL;
