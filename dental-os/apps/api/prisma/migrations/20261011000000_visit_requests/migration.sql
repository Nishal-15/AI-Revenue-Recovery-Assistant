-- CreateEnum
CREATE TYPE "DayPeriod" AS ENUM ('MORNING', 'AFTERNOON', 'EVENING');

-- CreateEnum
CREATE TYPE "VisitRequestStatus" AS ENUM ('PENDING', 'ALTERNATIVES_OFFERED', 'SCHEDULED', 'DECLINED', 'CANCELLED');

-- CreateTable
CREATE TABLE "visit_requests" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "doctorId" TEXT,
    "date" DATE NOT NULL,
    "period" "DayPeriod" NOT NULL,
    "patientNotes" TEXT,
    "status" "VisitRequestStatus" NOT NULL DEFAULT 'PENDING',
    "offeredOptions" JSONB,
    "clinicMessage" TEXT,
    "appointmentId" TEXT,
    "handledById" TEXT,
    "handledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "visit_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "visit_requests_reference_key" ON "visit_requests"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "visit_requests_appointmentId_key" ON "visit_requests"("appointmentId");

-- CreateIndex
CREATE INDEX "visit_requests_status_date_idx" ON "visit_requests"("status", "date");

-- CreateIndex
CREATE INDEX "visit_requests_patientId_status_idx" ON "visit_requests"("patientId", "status");

-- AddForeignKey
ALTER TABLE "visit_requests" ADD CONSTRAINT "visit_requests_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_requests" ADD CONSTRAINT "visit_requests_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_requests" ADD CONSTRAINT "visit_requests_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "doctors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_requests" ADD CONSTRAINT "visit_requests_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "appointments"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Same protection as 20261010000000_lock_down_public_schema for this new table:
-- no access through Supabase's Data API; the app connects as owner and bypasses RLS.
ALTER TABLE "visit_requests" ENABLE ROW LEVEL SECURITY;
