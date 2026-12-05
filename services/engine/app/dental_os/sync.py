"""Copy the Dental OS's own records into the recovery practice tables, for the linked clinic.

The Dental OS (äesthetiq foundation) shares this database: its tables live in the public schema
(Prisma, camelCase columns). It stays the source of truth; this copy is one-way and runs before every
scan, so detection, attribution and reports see the clinic's real patients, appointments, planned
treatment, follow-up reviews and enquiries.

  public.patients              -> recovery.patients            (soft-deleted patients are removed)
  public.appointments          -> recovery.appointments        (last 400 days and everything ahead)
  public.patient_reviews       -> recovery.planned_followups   kind 'recall'
  public.treatment_plan_items  -> recovery.planned_followups   kind 'treatment_step' (accepted plans)
  public.visit_requests        -> recovery.enquiries           source 'web_form'
  public.leads                 -> recovery.enquiries

The Dental OS sends appointment confirmations and reminders itself, so for the linked clinic the
recovery "unconfirmed appointment" sequence is switched off and anything it queued is cancelled.
"""

import logging
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from psycopg import Connection

logger = logging.getLogger(__name__)

Row = dict[str, Any]

# Staff roles that may use the module; anyone else loses access on the next sync.
ALLOWED_ROLES = ("SUPER_ADMIN",)
HISTORY_DAYS = 400


@dataclass
class DentalOsSyncResult:
    patients: int = 0
    patients_removed: int = 0
    appointments: int = 0
    followups: int = 0
    followups_removed: int = 0
    enquiries: int = 0
    staff_removed: int = 0
    reminders_cancelled: int = 0


LINKED_SQL = """
select c.timezone from recovery.clinics c where c.id = %(clinic_id)s and c.dental_os_linked
"""

# The Dental OS tables exist only where the Dental OS has been migrated into this database.
DENTAL_OS_PRESENT_SQL = """
select exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'patients' and column_name = 'patientCode'
) as present
"""

PATIENTS_SQL = """
insert into recovery.patients (clinic_id, dental_os_ref, full_name, phone, email, date_of_birth, last_visit_at, created_at)
select %(clinic_id)s, p.id, btrim(p."firstName" || ' ' || p."lastName"),
       coalesce(nullif(btrim(p."phoneE164"), ''), nullif(btrim(p.phone), '')),
       p.email::text, p."dateOfBirth",
       (select max(coalesce(a."completedAt", a."startsAt")) from public.appointments a
         where a."patientId" = p.id and a.status::text = 'COMPLETED'),
       p."createdAt"
from public.patients p
where p."deletedAt" is null
on conflict (clinic_id, dental_os_ref) where dental_os_ref is not null do update
set full_name = excluded.full_name, phone = excluded.phone, email = excluded.email,
    date_of_birth = excluded.date_of_birth, last_visit_at = excluded.last_visit_at
where (recovery.patients.full_name, recovery.patients.phone, recovery.patients.email,
       recovery.patients.date_of_birth, recovery.patients.last_visit_at)
  is distinct from (excluded.full_name, excluded.phone, excluded.email, excluded.date_of_birth, excluded.last_visit_at)
"""

REMOVED_PATIENTS_SQL = """
delete from recovery.patients r
where r.clinic_id = %(clinic_id)s and r.dental_os_ref is not null
  and not exists (select 1 from public.patients p where p.id = r.dental_os_ref and p."deletedAt" is null)
"""

# A patient's WhatsApp choice in the Dental OS. Opt-outs from anywhere else (a STOP reply, an erasure
# request, a staff decision in this module) are never overwritten.
CONSENTS_SQL = """
insert into recovery.consents (clinic_id, contact_phone, channel, status, source, recorded_at)
select distinct on (r.phone) %(clinic_id)s, r.phone, 'whatsapp',
       case when p."whatsappOptIn" then 'opted_in' else 'opted_out' end::recovery.consent_status,
       'dental_os', %(now)s
from public.patients p
join recovery.patients r on r.clinic_id = %(clinic_id)s and r.dental_os_ref = p.id
where p."deletedAt" is null and r.phone is not null
order by r.phone, p."updatedAt" desc
on conflict (clinic_id, contact_phone, channel) do update
set status = excluded.status, recorded_at = excluded.recorded_at
where recovery.consents.source = 'dental_os' and recovery.consents.status <> excluded.status
"""

APPOINTMENTS_SQL = """
insert into recovery.appointments
  (clinic_id, dental_os_ref, patient_id, starts_at, ends_at, status, treatment, estimated_value, source, confirmed_at, created_at)
select %(clinic_id)s, a.id, rp.id, a."startsAt",
       case when a."endsAt" > a."startsAt" then a."endsAt" end,
       (case a.status::text
          when 'PENDING' then 'scheduled'
          when 'CONFIRMED' then 'confirmed'
          when 'CHECKED_IN' then 'confirmed'
          when 'IN_PROGRESS' then 'confirmed'
          when 'COMPLETED' then 'completed'
          when 'NO_SHOW' then 'no_show'
          else 'cancelled' end)::recovery.appointment_status,
       s.name, round(s."basePricePaise" / 100.0, 2),
       (case a.source::text
          when 'WEBSITE' then 'online'
          when 'PATIENT_PORTAL' then 'online'
          when 'AI_RECEPTIONIST' then 'online'
          when 'WHATSAPP' then 'whatsapp'
          else 'front_desk' end)::recovery.booking_source,
       case when a.status::text in ('CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED')
            then coalesce(a."approvedAt", a."reminderConfirmedAt", a."updatedAt") end,
       a."createdAt"
from public.appointments a
join public.services s on s.id = a."serviceId"
join recovery.patients rp on rp.clinic_id = %(clinic_id)s and rp.dental_os_ref = a."patientId"
where a."startsAt" > %(since)s
on conflict (clinic_id, dental_os_ref) where dental_os_ref is not null do update
set patient_id = excluded.patient_id, starts_at = excluded.starts_at, ends_at = excluded.ends_at,
    status = excluded.status, treatment = excluded.treatment, estimated_value = excluded.estimated_value,
    confirmed_at = excluded.confirmed_at
where (recovery.appointments.patient_id, recovery.appointments.starts_at, recovery.appointments.ends_at,
       recovery.appointments.status, recovery.appointments.treatment, recovery.appointments.estimated_value,
       recovery.appointments.confirmed_at)
  is distinct from (excluded.patient_id, excluded.starts_at, excluded.ends_at, excluded.status,
                    excluded.treatment, excluded.estimated_value, excluded.confirmed_at)
"""

# A follow-up counts as booked once the patient has any appointment that is not cancelled from a week
# before it was due (reviews) or from the plan's acceptance (treatment steps, same treatment).
REVIEWS_SQL = """
insert into recovery.planned_followups
  (clinic_id, dental_os_ref, patient_id, kind, procedure, due_on, estimated_value, booked_appointment_id, completed_at, created_at)
select %(clinic_id)s, 'review:' || r.id, rp.id, 'recall',
       coalesce(nullif(btrim(r.purpose), ''), 'Follow-up review'), r."reviewDate", 0, b.id,
       case when r.status::text = 'COMPLETED' then coalesce(r."completedAt", r."updatedAt") end,
       r."createdAt"
from public.patient_reviews r
join recovery.patients rp on rp.clinic_id = %(clinic_id)s and rp.dental_os_ref = r."patientId"
left join lateral (
  select ra.id from recovery.appointments ra
  where ra.clinic_id = %(clinic_id)s and ra.patient_id = rp.id and ra.status <> 'cancelled'
    and ra.starts_at >= greatest(r."createdAt", (r."reviewDate" - 7)::timestamp at time zone %(tz)s)
  order by ra.starts_at limit 1
) b on true
where r.status::text in ('SCHEDULED', 'COMPLETED')
on conflict (clinic_id, dental_os_ref) where dental_os_ref is not null do update
set patient_id = excluded.patient_id, procedure = excluded.procedure, due_on = excluded.due_on,
    booked_appointment_id = excluded.booked_appointment_id, completed_at = excluded.completed_at
where (recovery.planned_followups.patient_id, recovery.planned_followups.procedure, recovery.planned_followups.due_on,
       recovery.planned_followups.booked_appointment_id, recovery.planned_followups.completed_at)
  is distinct from (excluded.patient_id, excluded.procedure, excluded.due_on,
                    excluded.booked_appointment_id, excluded.completed_at)
"""

# Phase 1 is due when the plan is accepted, each later phase two weeks after the previous one.
PLAN_ITEMS_SQL = """
insert into recovery.planned_followups
  (clinic_id, dental_os_ref, patient_id, kind, procedure, due_on, estimated_value, booked_appointment_id, completed_at, created_at)
select %(clinic_id)s, 'plan-item:' || i.id, rp.id, 'treatment_step', s.name,
       (tp."acceptedAt" at time zone %(tz)s)::date + 14 * (greatest(i.phase, 1) - 1),
       greatest(round((i."unitPricePaise" * i.quantity - i."discountPaise") / 100.0, 2), 0),
       b.id,
       case when i.status::text = 'DONE' then tp."updatedAt" end,
       tp."acceptedAt"
from public.treatment_plan_items i
join public.treatment_plans tp on tp.id = i."planId"
join public.services s on s.id = i."serviceId"
join recovery.patients rp on rp.clinic_id = %(clinic_id)s and rp.dental_os_ref = tp."patientId"
left join lateral (
  select ra.id from recovery.appointments ra
  where ra.clinic_id = %(clinic_id)s and ra.patient_id = rp.id and ra.status <> 'cancelled'
    and ra.starts_at >= tp."acceptedAt" and (ra.treatment = s.name or i.status::text = 'SCHEDULED')
  order by ra.starts_at limit 1
) b on true
where tp."acceptedAt" is not null
  and tp.status::text in ('ACCEPTED', 'IN_PROGRESS', 'COMPLETED')
  and i.status::text in ('PLANNED', 'SCHEDULED', 'DONE')
on conflict (clinic_id, dental_os_ref) where dental_os_ref is not null do update
set patient_id = excluded.patient_id, procedure = excluded.procedure, due_on = excluded.due_on,
    estimated_value = excluded.estimated_value, booked_appointment_id = excluded.booked_appointment_id,
    completed_at = excluded.completed_at
where (recovery.planned_followups.patient_id, recovery.planned_followups.procedure, recovery.planned_followups.due_on,
       recovery.planned_followups.estimated_value, recovery.planned_followups.booked_appointment_id,
       recovery.planned_followups.completed_at)
  is distinct from (excluded.patient_id, excluded.procedure, excluded.due_on, excluded.estimated_value,
                    excluded.booked_appointment_id, excluded.completed_at)
"""

# Cancelled reviews, cancelled plan items and declined plans are no longer expected visits.
REMOVED_FOLLOWUPS_SQL = """
delete from recovery.planned_followups f
where f.clinic_id = %(clinic_id)s and f.dental_os_ref is not null
  and not exists (
    select 1 from public.patient_reviews r
    where f.dental_os_ref = 'review:' || r.id and r.status::text in ('SCHEDULED', 'COMPLETED')
  )
  and not exists (
    select 1 from public.treatment_plan_items i join public.treatment_plans tp on tp.id = i."planId"
    where f.dental_os_ref = 'plan-item:' || i.id and tp."acceptedAt" is not null
      and tp.status::text in ('ACCEPTED', 'IN_PROGRESS', 'COMPLETED')
      and i.status::text in ('PLANNED', 'SCHEDULED', 'DONE')
  )
"""

# The Dental OS decides when an enquiry is booked or lost; "contacted" only moves a new enquiry on,
# so a status the engine or staff set here is not pulled back.
ENQUIRY_CONFLICT = """
on conflict (clinic_id, dental_os_ref) where dental_os_ref is not null do update
set patient_id = coalesce(excluded.patient_id, recovery.enquiries.patient_id),
    contact_name = excluded.contact_name, contact_phone = excluded.contact_phone,
    status = case when excluded.status in ('booked', 'lost') then excluded.status
                  when recovery.enquiries.status = 'new' then excluded.status
                  else recovery.enquiries.status end,
    first_response_at = coalesce(recovery.enquiries.first_response_at, excluded.first_response_at),
    booked_appointment_id = coalesce(excluded.booked_appointment_id, recovery.enquiries.booked_appointment_id)
where (recovery.enquiries.patient_id, recovery.enquiries.contact_name, recovery.enquiries.contact_phone,
       recovery.enquiries.status, recovery.enquiries.first_response_at, recovery.enquiries.booked_appointment_id)
  is distinct from (coalesce(excluded.patient_id, recovery.enquiries.patient_id), excluded.contact_name,
                    excluded.contact_phone,
                    case when excluded.status in ('booked', 'lost') then excluded.status
                         when recovery.enquiries.status = 'new' then excluded.status
                         else recovery.enquiries.status end,
                    coalesce(recovery.enquiries.first_response_at, excluded.first_response_at),
                    coalesce(excluded.booked_appointment_id, recovery.enquiries.booked_appointment_id))
"""

VISIT_REQUESTS_SQL = (
    """
insert into recovery.enquiries
  (clinic_id, dental_os_ref, patient_id, contact_name, contact_phone, source, message, status,
   received_at, first_response_at, booked_appointment_id, created_at)
select %(clinic_id)s, 'visit-request:' || v.id, rp.id, rp.full_name, rp.phone, 'web_form',
       'Visit request: ' || s.name || ', ' || to_char(v.date, 'DD Mon') || ' (' || lower(v.period::text) || ')',
       (case v.status::text
          when 'PENDING' then 'new'
          when 'ALTERNATIVES_OFFERED' then 'contacted'
          when 'SCHEDULED' then 'booked'
          else 'lost' end)::recovery.enquiry_status,
       v."createdAt",
       case when v.status::text <> 'PENDING' then coalesce(v."handledAt", v."updatedAt") end,
       ra.id, v."createdAt"
from public.visit_requests v
join public.services s on s.id = v."serviceId"
join recovery.patients rp on rp.clinic_id = %(clinic_id)s and rp.dental_os_ref = v."patientId"
left join recovery.appointments ra on ra.clinic_id = %(clinic_id)s and ra.dental_os_ref = v."appointmentId"
where rp.phone is not null and v."createdAt" > %(since)s
"""
    + ENQUIRY_CONFLICT
)

LEADS_SQL = (
    """
insert into recovery.enquiries
  (clinic_id, dental_os_ref, patient_id, contact_name, contact_phone, source, message, status,
   received_at, first_response_at, created_at)
select %(clinic_id)s, 'lead:' || l.id, rp.id, l.name, l.phone,
       (case lower(l.source)
          when 'whatsapp' then 'whatsapp'
          when 'walk-in' then 'walk_in'
          when 'phone' then 'phone'
          when 'website' then 'web_form'
          when 'ai-receptionist' then 'web_form'
          else 'other' end)::recovery.enquiry_source,
       l.message,
       (case l.status::text
          when 'NEW' then 'new'
          when 'CONTACTED' then 'contacted'
          when 'LOST' then 'lost'
          else 'booked' end)::recovery.enquiry_status,
       l."createdAt",
       case when l.status::text <> 'NEW' then l."updatedAt" end,
       l."createdAt"
from public.leads l
left join public.patients p on p."leadId" = l.id and p."deletedAt" is null
left join recovery.patients rp on rp.clinic_id = %(clinic_id)s and rp.dental_os_ref = p.id
where nullif(btrim(l.phone), '') is not null and l."createdAt" > %(since)s
"""
    + ENQUIRY_CONFLICT
)

# Staff created by the Dental OS bridge carry dental_os_user_id in their (server-only) app metadata.
STAFF_LINK_PRESENT_SQL = """
select exists (
  select 1 from information_schema.columns
  where table_schema = 'auth' and table_name = 'users' and column_name = 'raw_app_meta_data'
) as present
"""

REMOVED_STAFF_SQL = """
delete from recovery.clinic_staff s
using auth.users u
where s.clinic_id = %(clinic_id)s and u.id = s.user_id
  and u.raw_app_meta_data ? 'dental_os_user_id'
  and not exists (
    select 1 from public.users du
    where du.id = u.raw_app_meta_data ->> 'dental_os_user_id'
      and du.status::text = 'ACTIVE' and du.role::text = any(%(roles)s)
  )
"""

DISABLE_APPOINTMENT_REMINDERS_SQL = """
update recovery.automation_rules set is_active = false
where clinic_id = %(clinic_id)s and leak_type = 'unconfirmed_appointment' and is_active
"""

CANCEL_APPOINTMENT_REMINDERS_SQL = """
update recovery.outreach_messages m
set status = 'cancelled', error = 'Appointment reminders are sent by the Dental OS'
from recovery.recovery_items i
where m.clinic_id = %(clinic_id)s and m.recovery_item_id = i.id
  and i.leak_type = 'unconfirmed_appointment'
  and m.direction = 'outbound' and m.status in ('queued', 'awaiting_approval')
"""


def _run(conn: Connection[Row], sql: str, params: dict[str, Any]) -> int:
    with conn.cursor() as cursor:
        cursor.execute(sql, params)
        return max(cursor.rowcount, 0)


def _present(conn: Connection[Row], sql: str) -> bool:
    with conn.cursor() as cursor:
        cursor.execute(sql)
        row = cursor.fetchone()
    return bool(row and row["present"])


def sync_dental_os(conn: Connection[Row], clinic_id: UUID, now: datetime) -> DentalOsSyncResult | None:
    """None when the clinic is not linked to the Dental OS, or the Dental OS tables are not in this database."""
    with conn.cursor() as cursor:
        cursor.execute(LINKED_SQL, {"clinic_id": clinic_id})
        clinic = cursor.fetchone()
    if clinic is None:
        return None
    if not _present(conn, DENTAL_OS_PRESENT_SQL):
        logger.warning("clinic %s is linked to the Dental OS, but its tables are not in this database", clinic_id)
        return None

    params = {"clinic_id": clinic_id, "now": now, "since": now - timedelta(days=HISTORY_DAYS), "tz": clinic["timezone"]}
    result = DentalOsSyncResult()
    # One transaction: the scan that follows never sees a half-copied clinic.
    with conn.transaction():
        result.patients = _run(conn, PATIENTS_SQL, params)
        result.patients_removed = _run(conn, REMOVED_PATIENTS_SQL, params)
        _run(conn, CONSENTS_SQL, params)
        result.appointments = _run(conn, APPOINTMENTS_SQL, params)
        result.followups = _run(conn, REVIEWS_SQL, params) + _run(conn, PLAN_ITEMS_SQL, params)
        result.followups_removed = _run(conn, REMOVED_FOLLOWUPS_SQL, params)
        result.enquiries = _run(conn, VISIT_REQUESTS_SQL, params) + _run(conn, LEADS_SQL, params)
        if _present(conn, STAFF_LINK_PRESENT_SQL):
            result.staff_removed = _run(conn, REMOVED_STAFF_SQL, {**params, "roles": list(ALLOWED_ROLES)})
        _run(conn, DISABLE_APPOINTMENT_REMINDERS_SQL, params)
        result.reminders_cancelled = _run(conn, CANCEL_APPOINTMENT_REMINDERS_SQL, params)
    return result
