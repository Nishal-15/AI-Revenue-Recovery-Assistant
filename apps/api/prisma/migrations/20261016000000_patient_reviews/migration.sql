-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('SCHEDULED', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "patient_reviews" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "doctorId" TEXT,
    "reviewDate" DATE NOT NULL,
    "period" "DayPeriod",
    "purpose" TEXT,
    "status" "ReviewStatus" NOT NULL DEFAULT 'SCHEDULED',
    "createdById" TEXT NOT NULL,
    "remindAt" TIMESTAMPTZ(3),
    "reminderSetByRole" "Role",
    "reminderSentAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "patient_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "patient_reviews_patientId_reviewDate_idx" ON "patient_reviews"("patientId", "reviewDate");

-- CreateIndex
CREATE INDEX "patient_reviews_doctorId_reviewDate_idx" ON "patient_reviews"("doctorId", "reviewDate");

-- CreateIndex
CREATE INDEX "patient_reviews_status_reviewDate_idx" ON "patient_reviews"("status", "reviewDate");

-- CreateIndex
CREATE INDEX "patient_reviews_remindAt_idx" ON "patient_reviews"("remindAt");

-- AddForeignKey
ALTER TABLE "patient_reviews" ADD CONSTRAINT "patient_reviews_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_reviews" ADD CONSTRAINT "patient_reviews_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "doctors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_reviews" ADD CONSTRAINT "patient_reviews_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Only patients' reviews still waiting for a reminder are scanned every minute.
CREATE INDEX "patient_reviews_reminder_due_idx" ON "patient_reviews"("remindAt") WHERE "reminderSentAt" IS NULL AND "status" = 'SCHEDULED';

-- Same defence in depth as every other table (see 20261010000000_lock_down_public_schema).
ALTER TABLE "patient_reviews" ENABLE ROW LEVEL SECURITY;
