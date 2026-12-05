-- Link to the Dental OS (äesthetiq foundation), which shares this database.
--
-- The Dental OS owns patients, appointments, treatment plans, reviews and enquiries (its tables in
-- the public schema). The engine copies them into the recovery practice tables on every scan
-- (services/engine/app/dental_os/sync.py), so detection, attribution and reports work unchanged.
-- dental_os_ref holds the Dental OS row id, so copying again updates rows instead of duplicating them.
--
-- The Dental OS also sends its own appointment confirmations and reminders, so a linked clinic never
-- runs the recovery "Confirm upcoming appointments" sequence (see the sync).

alter table recovery.clinics
  add column if not exists dental_os_linked boolean not null default false;

-- One database, one Dental OS clinic.
create unique index if not exists clinics_dental_os_linked_idx
  on recovery.clinics (dental_os_linked) where dental_os_linked;

alter table recovery.patients          add column if not exists dental_os_ref text;
alter table recovery.appointments      add column if not exists dental_os_ref text;
alter table recovery.planned_followups add column if not exists dental_os_ref text;
alter table recovery.enquiries         add column if not exists dental_os_ref text;

create unique index if not exists patients_dental_os_ref_idx
  on recovery.patients (clinic_id, dental_os_ref) where dental_os_ref is not null;
create unique index if not exists appointments_dental_os_ref_idx
  on recovery.appointments (clinic_id, dental_os_ref) where dental_os_ref is not null;
create unique index if not exists planned_followups_dental_os_ref_idx
  on recovery.planned_followups (clinic_id, dental_os_ref) where dental_os_ref is not null;
create unique index if not exists enquiries_dental_os_ref_idx
  on recovery.enquiries (clinic_id, dental_os_ref) where dental_os_ref is not null;
