-- With the Dental OS (äesthetiq foundation), patients get messages from ONE system: the Dental OS
-- sends every WhatsApp, SMS and email (confirmations, reminders, follow-ups). Revenue Recovery
-- finds who needs following up; staff then call them or message them from the Dental OS.
--
-- So for the clinic linked to the Dental OS:
--   * no outgoing message can be added to recovery.outreach_messages (from the module or anywhere);
--   * messages already waiting are cancelled.
-- The engine applies the same rule (it plans and sends nothing for a linked clinic), and the module
-- hides its Messages tab and "Send WhatsApp" buttons; this is the database-level guarantee.
-- Incoming messages (replies) are not affected.

create or replace function recovery.refuse_outbound_for_dental_os_clinic()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.direction = 'outbound' and exists (
    select 1 from recovery.clinics c where c.id = new.clinic_id and c.dental_os_linked
  ) then
    raise exception 'Patient messages for this clinic are sent from the Dental OS'
      using errcode = 'P0001', hint = 'Use the Dental OS to message the patient.';
  end if;
  return new;
end;
$$;

revoke all on function recovery.refuse_outbound_for_dental_os_clinic() from public;

drop trigger if exists outreach_messages_dental_os_guard on recovery.outreach_messages;
create trigger outreach_messages_dental_os_guard
  before insert on recovery.outreach_messages
  for each row execute function recovery.refuse_outbound_for_dental_os_clinic();

update recovery.outreach_messages m
   set status = 'cancelled', error = 'Patient messages are sent from the Dental OS'
  from recovery.clinics c
 where c.id = m.clinic_id and c.dental_os_linked
   and m.direction = 'outbound' and m.status in ('queued', 'awaiting_approval');
