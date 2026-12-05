"""The Dental OS copy against a real Postgres with the project's migrations applied.

Start one with `npm run db:test` (repo root), then:
  TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54329/postgres pytest
Skipped when TEST_DATABASE_URL is not set.

The Dental OS tables are stood in by minimal copies of its public schema (Prisma: camelCase columns,
enums compared as text), created once per module.
"""

import os
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from psycopg.rows import dict_row

from app.dental_os.sync import sync_dental_os
from app.jobs import run_clinic_cycle

DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE_URL, reason="TEST_DATABASE_URL not set")

NOW = datetime(2026, 11, 12, 6, 0, tzinfo=UTC)  # 11:30 in Asia/Kolkata
TODAY = date(2026, 11, 12)

Conn = psycopg.Connection[dict[str, Any]]

DENTAL_OS_TABLES = """
create table if not exists public.users (id text primary key, status text not null, role text not null);
create table if not exists public.patients (
  id text primary key, "patientCode" text not null, "firstName" text not null, "lastName" text not null,
  email text, phone text not null, "phoneE164" text, "dateOfBirth" date, "whatsappOptIn" boolean not null default true,
  "leadId" text, "createdAt" timestamptz not null, "updatedAt" timestamptz not null, "deletedAt" timestamptz);
create table if not exists public.services (id text primary key, name text not null, "basePricePaise" integer not null);
create table if not exists public.appointments (
  id text primary key, "patientId" text not null, "serviceId" text not null, "startsAt" timestamptz not null,
  "endsAt" timestamptz not null, status text not null, source text not null, "approvedAt" timestamptz,
  "reminderConfirmedAt" timestamptz, "completedAt" timestamptz, "createdAt" timestamptz not null,
  "updatedAt" timestamptz not null);
create table if not exists public.patient_reviews (
  id text primary key, "patientId" text not null, "reviewDate" date not null, purpose text, status text not null,
  "completedAt" timestamptz, "createdAt" timestamptz not null, "updatedAt" timestamptz not null);
create table if not exists public.treatment_plans (
  id text primary key, "patientId" text not null, status text not null, "acceptedAt" timestamptz,
  "updatedAt" timestamptz not null);
create table if not exists public.treatment_plan_items (
  id text primary key, "planId" text not null, "serviceId" text not null, phase integer not null default 1,
  quantity integer not null default 1, "unitPricePaise" integer not null, "discountPaise" integer not null default 0,
  status text not null);
create table if not exists public.visit_requests (
  id text primary key, "patientId" text not null, "serviceId" text not null, date date not null, period text not null,
  status text not null, "appointmentId" text, "handledAt" timestamptz, "createdAt" timestamptz not null,
  "updatedAt" timestamptz not null);
create table if not exists public.leads (
  id text primary key, name text not null, phone text not null, source text not null, message text,
  status text not null, "createdAt" timestamptz not null, "updatedAt" timestamptz not null);
alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}';
"""


@pytest.fixture(scope="module")
def conn():
    assert DATABASE_URL
    with psycopg.connect(DATABASE_URL, row_factory=dict_row, autocommit=True, prepare_threshold=None) as connection:
        connection.execute(DENTAL_OS_TABLES)
        yield connection


def execute(conn: Conn, sql: str, **params: Any) -> None:
    with conn.cursor() as cursor:
        cursor.execute(sql, params)


def one(conn: Conn, sql: str, **params: Any) -> dict[str, Any] | None:
    with conn.cursor() as cursor:
        cursor.execute(sql, params)
        return cursor.fetchone()


def rows(conn: Conn, sql: str, **params: Any) -> list[dict[str, Any]]:
    with conn.cursor() as cursor:
        cursor.execute(sql, params)
        return cursor.fetchall()


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid4().hex[:12]}"


class DentalOs:
    """A Dental OS clinic with one patient of each kind, and a recovery clinic linked to it."""

    def __init__(self, conn: Conn) -> None:
        self.conn = conn
        execute(
            conn,
            """
            truncate public.users, public.patients, public.services, public.appointments, public.patient_reviews,
                     public.treatment_plans, public.treatment_plan_items, public.visit_requests, public.leads
            """,
        )
        execute(conn, "update recovery.clinics set dental_os_linked = false where dental_os_linked")
        row = one(conn, "insert into recovery.clinics (name, dental_os_linked) values ('äesthetiq foundation', true) returning id")
        assert row
        self.clinic_id: UUID = row["id"]
        execute(conn, "insert into recovery.clinic_settings (clinic_id) values (%(c)s)", c=self.clinic_id)
        execute(conn, "select recovery.install_default_automations(%(c)s)", c=self.clinic_id)

        self.service = new_id("svc")
        execute(conn, "insert into public.services values (%(id)s, 'Dental implants', 4500000)", id=self.service)
        self.patient = self.add_patient("Asha", "Raman", "+919800000001")

    def add_patient(self, first: str, last: str, phone: str, opt_in: bool = True) -> str:
        pid = new_id("pat")
        execute(
            self.conn,
            """insert into public.patients ("id", "patientCode", "firstName", "lastName", phone, "phoneE164",
                 "whatsappOptIn", "createdAt", "updatedAt")
               values (%(id)s, %(code)s, %(f)s, %(l)s, %(p)s, %(p)s, %(o)s, %(t)s, %(t)s)""",
            id=pid, code=f"AF-2026-{uuid4().int % 1_000_000:06d}", f=first, l=last, p=phone, o=opt_in, t=NOW - timedelta(days=200),
        )
        return pid

    def add_appointment(self, patient: str, starts_at: datetime, status: str, created_at: datetime | None = None) -> str:
        aid = new_id("apt")
        execute(
            self.conn,
            """insert into public.appointments (id, "patientId", "serviceId", "startsAt", "endsAt", status, source,
                 "createdAt", "updatedAt")
               values (%(id)s, %(p)s, %(s)s, %(st)s, %(en)s, %(status)s, 'WEBSITE', %(c)s, %(c)s)""",
            id=aid, p=patient, s=self.service, st=starts_at, en=starts_at + timedelta(minutes=45), status=status,
            c=created_at or NOW - timedelta(days=3),
        )
        return aid

    def sync(self):
        return sync_dental_os(self.conn, self.clinic_id, NOW)

    def recovery_patient(self, dental_os_id: str) -> dict[str, Any] | None:
        return one(
            self.conn,
            "select * from recovery.patients where clinic_id = %(c)s and dental_os_ref = %(r)s",
            c=self.clinic_id, r=dental_os_id,
        )


def test_unlinked_clinic_is_left_alone(conn: Conn) -> None:
    DentalOs(conn)
    other = one(conn, "insert into recovery.clinics (name) values ('Standalone clinic') returning id")
    assert other
    assert sync_dental_os(conn, other["id"], NOW) is None
    assert rows(conn, "select 1 from recovery.patients where clinic_id = %(c)s", c=other["id"]) == []


def test_copies_patients_and_appointments_once(conn: Conn) -> None:
    os_ = DentalOs(conn)
    pending = os_.add_appointment(os_.patient, NOW + timedelta(hours=30), "PENDING")
    os_.add_appointment(os_.patient, NOW - timedelta(days=60), "COMPLETED")

    first = os_.sync()
    assert first and first.patients == 1 and first.appointments == 2

    patient = os_.recovery_patient(os_.patient)
    assert patient and patient["full_name"] == "Asha Raman" and patient["phone"] == "+919800000001"
    assert patient["last_visit_at"] == NOW - timedelta(days=60)
    appointment = one(conn, "select * from recovery.appointments where dental_os_ref = %(r)s", r=pending)
    assert appointment and appointment["status"] == "scheduled" and appointment["source"] == "online"
    assert appointment["treatment"] == "Dental implants" and appointment["estimated_value"] == 45000
    # Attribution measures from when the booking was made, not from when it was copied.
    assert appointment["created_at"] == NOW - timedelta(days=3)

    second = os_.sync()
    assert second and second.patients == 0 and second.appointments == 0

    execute(conn, """update public.appointments set status = 'CONFIRMED', "approvedAt" = %(t)s where id = %(id)s""", t=NOW, id=pending)
    third = os_.sync()
    assert third and third.appointments == 1
    assert one(conn, "select status from recovery.appointments where dental_os_ref = %(r)s", r=pending) == {"status": "confirmed"}


def test_removed_patients_disappear(conn: Conn) -> None:
    os_ = DentalOs(conn)
    os_.sync()
    execute(conn, """update public.patients set "deletedAt" = %(t)s where id = %(id)s""", t=NOW, id=os_.patient)
    result = os_.sync()
    assert result and result.patients_removed == 1
    assert os_.recovery_patient(os_.patient) is None


def test_dental_os_owns_appointment_reminders(conn: Conn) -> None:
    os_ = DentalOs(conn)
    os_.add_appointment(os_.patient, NOW + timedelta(hours=30), "PENDING")
    cycle = run_clinic_cycle(conn, os_.clinic_id, NOW)

    # The unconfirmed appointment still shows on the worklist ...
    leaks = rows(conn, "select leak_type from recovery.recovery_items where clinic_id = %(c)s", c=os_.clinic_id)
    assert {"leak_type": "unconfirmed_appointment"} in leaks
    # ... but no recovery reminder is planned for it: the Dental OS sends those.
    assert rows(
        conn, "select 1 from recovery.automation_rules where clinic_id = %(c)s and leak_type = 'unconfirmed_appointment' and is_active",
        c=os_.clinic_id,
    ) == []
    assert rows(
        conn,
        """select 1 from recovery.outreach_messages m join recovery.recovery_items i on i.id = m.recovery_item_id
           where m.clinic_id = %(c)s and i.leak_type = 'unconfirmed_appointment' and m.status in ('queued', 'awaiting_approval')""",
        c=os_.clinic_id,
    ) == []
    assert cycle.dental_os is not None


def test_overdue_reviews_and_treatment_steps_become_followups(conn: Conn) -> None:
    os_ = DentalOs(conn)
    review = new_id("rev")
    execute(
        conn,
        """insert into public.patient_reviews (id, "patientId", "reviewDate", purpose, status, "createdAt", "updatedAt")
           values (%(id)s, %(p)s, %(d)s, 'Post-treatment review', 'SCHEDULED', %(c)s, %(c)s)""",
        id=review, p=os_.patient, d=TODAY - timedelta(days=10), c=NOW - timedelta(days=40),
    )
    plan, item = new_id("plan"), new_id("item")
    execute(
        conn,
        """insert into public.treatment_plans (id, "patientId", status, "acceptedAt", "updatedAt")
           values (%(id)s, %(p)s, 'ACCEPTED', %(a)s, %(a)s)""",
        id=plan, p=os_.patient, a=NOW - timedelta(days=30),
    )
    execute(
        conn,
        """insert into public.treatment_plan_items (id, "planId", "serviceId", phase, quantity, "unitPricePaise", "discountPaise", status)
           values (%(id)s, %(plan)s, %(s)s, 1, 2, 2500000, 500000, 'PLANNED')""",
        id=item, plan=plan, s=os_.service,
    )
    os_.sync()
    followups = {
        r["dental_os_ref"]: r
        for r in rows(conn, "select * from recovery.planned_followups where clinic_id = %(c)s", c=os_.clinic_id)
    }
    assert followups[f"review:{review}"]["kind"] == "recall"
    assert followups[f"review:{review}"]["procedure"] == "Post-treatment review"
    step = followups[f"plan-item:{item}"]
    assert step["kind"] == "treatment_step" and step["estimated_value"] == 45000
    assert step["booked_appointment_id"] is None

    run_clinic_cycle(conn, os_.clinic_id, NOW)
    lapsed = rows(
        conn, "select followup_id from recovery.recovery_items where clinic_id = %(c)s and leak_type = 'lapsed_patient'",
        c=os_.clinic_id,
    )
    assert len(lapsed) == 2

    # The patient books the implant: the step counts as booked. The review is cancelled: it goes away.
    os_.add_appointment(os_.patient, NOW + timedelta(days=5), "CONFIRMED", created_at=NOW - timedelta(hours=1))
    execute(conn, "update public.patient_reviews set status = 'CANCELLED' where id = %(id)s", id=review)
    result = os_.sync()
    assert result and result.followups_removed == 1
    booked = one(conn, "select booked_appointment_id from recovery.planned_followups where dental_os_ref = %(r)s", r=f"plan-item:{item}")
    assert booked and booked["booked_appointment_id"] is not None


def test_visit_requests_and_leads_become_enquiries(conn: Conn) -> None:
    os_ = DentalOs(conn)
    request, lead = new_id("vr"), new_id("lead")
    execute(
        conn,
        """insert into public.visit_requests (id, "patientId", "serviceId", date, period, status, "createdAt", "updatedAt")
           values (%(id)s, %(p)s, %(s)s, %(d)s, 'MORNING', 'PENDING', %(c)s, %(c)s)""",
        id=request, p=os_.patient, s=os_.service, d=TODAY + timedelta(days=2), c=NOW - timedelta(hours=2),
    )
    execute(
        conn,
        """insert into public.leads (id, name, phone, source, message, status, "createdAt", "updatedAt")
           values (%(id)s, 'Ravi K', '+919800000002', 'whatsapp', 'Do you do aligners?', 'NEW', %(c)s, %(c)s)""",
        id=lead, c=NOW - timedelta(hours=3),
    )
    os_.sync()
    enquiries = {
        r["dental_os_ref"]: r for r in rows(conn, "select * from recovery.enquiries where clinic_id = %(c)s", c=os_.clinic_id)
    }
    visit = enquiries[f"visit-request:{request}"]
    assert visit["status"] == "new" and visit["source"] == "web_form" and visit["contact_phone"] == "+919800000001"
    assert visit["message"].startswith("Visit request: Dental implants")
    assert enquiries[f"lead:{lead}"]["source"] == "whatsapp"

    run_clinic_cycle(conn, os_.clinic_id, NOW)
    missed = rows(
        conn, "select 1 from recovery.recovery_items where clinic_id = %(c)s and leak_type = 'missed_enquiry'", c=os_.clinic_id
    )
    assert len(missed) == 2

    # Staff mark the lead as contacted here; the Dental OS still says NEW: the copy doesn't undo that.
    execute(conn, "update recovery.enquiries set status = 'contacted' where dental_os_ref = %(r)s", r=f"lead:{lead}")
    os_.sync()
    assert one(conn, "select status from recovery.enquiries where dental_os_ref = %(r)s", r=f"lead:{lead}") == {"status": "contacted"}
    # The Dental OS marks it lost: that wins.
    execute(conn, "update public.leads set status = 'LOST' where id = %(id)s", id=lead)
    os_.sync()
    assert one(conn, "select status from recovery.enquiries where dental_os_ref = %(r)s", r=f"lead:{lead}") == {"status": "lost"}


def test_whatsapp_choice_follows_the_dental_os_but_never_undoes_a_stop(conn: Conn) -> None:
    os_ = DentalOs(conn)
    quiet = os_.add_patient("Meena", "S", "+919800000003", opt_in=False)
    stopped = os_.add_patient("Kiran", "P", "+919800000004", opt_in=True)
    execute(
        conn,
        """insert into recovery.consents (clinic_id, contact_phone, channel, status, source)
           values (%(c)s, '+919800000004', 'whatsapp', 'opted_out', 'whatsapp_reply_stop')""",
        c=os_.clinic_id,
    )
    os_.sync()
    consent = {
        r["contact_phone"]: r for r in rows(conn, "select * from recovery.consents where clinic_id = %(c)s", c=os_.clinic_id)
    }
    assert consent["+919800000003"]["status"] == "opted_out" and consent["+919800000003"]["source"] == "dental_os"
    assert consent["+919800000004"]["status"] == "opted_out" and consent["+919800000004"]["source"] == "whatsapp_reply_stop"
    assert consent["+919800000001"]["status"] == "opted_in"

    execute(conn, """update public.patients set "whatsappOptIn" = true, "updatedAt" = %(t)s where id = %(id)s""", t=NOW, id=quiet)
    os_.sync()
    assert one(conn, "select status from recovery.consents where contact_phone = '+919800000003'") == {"status": "opted_in"}
    assert stopped


def test_staff_who_lose_access_in_the_dental_os_lose_it_here(conn: Conn) -> None:
    os_ = DentalOs(conn)
    staff = {}
    # Only the Super Admin keeps access (clinic decision): doctors and receptionists are removed too.
    for name, role, status in [("admin", "SUPER_ADMIN", "ACTIVE"), ("doctor", "DOCTOR", "ACTIVE"), ("nurse", "NURSE", "ACTIVE"), ("left", "RECEPTIONIST", "DEACTIVATED")]:
        user_id, dental_os_user = uuid4(), new_id("usr")
        execute(conn, "insert into public.users values (%(id)s, %(s)s, %(r)s)", id=dental_os_user, s=status, r=role)
        execute(
            conn,
            "insert into auth.users (id, email, raw_app_meta_data) values (%(id)s, %(e)s, %(m)s::jsonb)",
            id=user_id, e=f"{name}.{uuid4().hex[:6]}@clinic.test", m=f'{{"dental_os_user_id": "{dental_os_user}"}}',
        )
        execute(
            conn, "insert into recovery.clinic_staff (clinic_id, user_id, full_name, role) values (%(c)s, %(u)s, %(n)s, 'front_desk')",
            c=os_.clinic_id, u=user_id, n=name,
        )
        staff[name] = user_id
    # Someone added by hand (not through the Dental OS) is not touched.
    manual = uuid4()
    execute(conn, "insert into auth.users (id, email) values (%(id)s, %(e)s)", id=manual, e=f"owner.{uuid4().hex[:6]}@clinic.test")
    execute(
        conn, "insert into recovery.clinic_staff (clinic_id, user_id, full_name, role) values (%(c)s, %(u)s, 'Owner', 'owner')",
        c=os_.clinic_id, u=manual,
    )

    result = os_.sync()
    assert result and result.staff_removed == 3
    left = {r["user_id"] for r in rows(conn, "select user_id from recovery.clinic_staff where clinic_id = %(c)s", c=os_.clinic_id)}
    assert left == {staff["admin"], manual}


class _CountingSender:
    """Stands in for WhatsApp: records anything the dispatcher tries to send."""

    def __init__(self) -> None:
        self.sent = 0

    def send(self, message: Any) -> str:
        self.sent += 1
        return f"test.{uuid4().hex}"


def test_a_linked_clinic_never_messages_patients_from_here(conn: Conn) -> None:
    """With the Dental OS, patients get messages from one system only: the Dental OS."""
    from app.outreach.dispatcher import dispatch_due

    os_ = DentalOs(conn)
    insert = """insert into recovery.outreach_messages (clinic_id, direction, contact_phone, body, status)
                values (%(c)s, %(d)s, '+919800000001', 'Hi Asha', 'queued') returning id"""

    # 1. Nothing can add an outgoing message for the linked clinic (the module, a script, anything).
    with pytest.raises(psycopg.errors.RaiseException, match="sent from the Dental OS"):
        execute(conn, insert, c=os_.clinic_id, d="outbound")

    # 2. A message left waiting from before the link is never sent...
    execute(conn, "alter table recovery.outreach_messages disable trigger outreach_messages_dental_os_guard")
    try:
        waiting = one(conn, insert, c=os_.clinic_id, d="outbound")
    finally:
        execute(conn, "alter table recovery.outreach_messages enable trigger outreach_messages_dental_os_guard")
    assert waiting
    sender = _CountingSender()
    dispatch_due(conn, sender, NOW + timedelta(days=1), clinic_id=os_.clinic_id)  # type: ignore[arg-type]
    assert sender.sent == 0

    # 3. ...and the next cycle cancels it, without planning any automatic message.
    run_clinic_cycle(conn, os_.clinic_id, NOW)
    row = one(conn, "select status, error from recovery.outreach_messages where id = %(id)s", id=waiting["id"])
    assert row and row["status"] == "cancelled" and "Dental OS" in row["error"]
    planned = one(conn, """select count(*) as n from recovery.outreach_messages
                           where clinic_id = %(c)s and direction = 'outbound' and status <> 'cancelled'""", c=os_.clinic_id)
    assert planned and planned["n"] == 0

    # 4. Replies from patients still come in.
    reply = one(conn, insert.replace("'queued'", "'delivered'"), c=os_.clinic_id, d="inbound")
    assert reply
