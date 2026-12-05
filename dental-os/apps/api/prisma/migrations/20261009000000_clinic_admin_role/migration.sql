-- Adds the Clinic Admin role (runs the clinic day-to-day; Super Admin keeps
-- platform settings and administrator management). Additive: no data changes.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'CLINIC_ADMIN' AFTER 'SUPER_ADMIN';
