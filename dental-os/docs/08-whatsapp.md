# 08 · WhatsApp Business Platform (Cloud API)

Dental OS sends appointment messages through Meta's **WhatsApp Cloud API**. All credentials stay in the API's `.env`; the browser never sees them.

## What is implemented

| Event | Template | Variables (in order) |
|---|---|---|
| Online request received | `appointment_requested_v1` | first name, service, date/time, reference |
| Confirmed (approved or booked by staff) | `appointment_confirmed_v1` | first name, service, doctor, date/time, reference |
| Request declined | `appointment_unavailable_v1` | first name, date/time, rebooking link |
| Rescheduled | `appointment_rescheduled_v1` | first name, service, new date/time, reference |
| Cancelled | `appointment_cancelled_v1` | first name, date/time, rebooking link |
| Reminder (default 16 h before the confirmed time — see doc 10) | `appointment_reminder_v2` | first name, when ("tomorrow at 10:00 am"), service, doctor · **quick-reply buttons** "Confirm" and "Reschedule" |
| Doctor reminder (same lead time) | `doctor_appointment_reminder_v1` | doctor, patient name, Patient ID, when, service |
| Doctor's daily schedule | `doctor_daily_schedule_v1` | doctor, date, number of patients, summary ("10:00 · Name (AF-…) · Service · confirmed; …") |
| Visit request received (patient chose a day + morning/afternoon/evening) | `visit_request_received_v1` | first name, service, day, part of day, reference |
| Doctor fully booked → alternative times offered | `visit_request_alternatives_v1` | first name, service, day, part of day, portal link |
| Visit request declined | `visit_request_declined_v1` | first name, service, day, portal link |
| Review scheduled by the clinic (doctor assigned) | `review_scheduled_v1` | first name, purpose ("Post-treatment review"), when ("on Thu, 10 Dec (morning)"), doctor |
| Review reminder (time chosen by the patient) | `review_reminder_v1` | first name, when ("tomorrow"), purpose, doctor |
| Payment received | `payment_receipt_v1` | first name, amount, invoice no., portal link |

Behaviour:

- **Honest status tracking.** Every message is a row in `notifications` (Admin → Communications) with status `QUEUED → SENT → DELIVERED → READ`, or `FAILED` with the provider's error. If WhatsApp is not configured, the row is `SKIPPED` with the error "Provider not configured — message not sent". Nothing is ever marked sent unless Meta accepted it.
- **Delivery receipts.** Meta calls the webhook (below) and the status is updated from Meta's `sent` / `delivered` / `read` / `failed` events. Webhook payloads are verified with the `X-Hub-Signature-256` HMAC using your App Secret; unsigned or forged calls are rejected.
- **No duplicates.** Each message has a `dedupeKey`, e.g. `reminder:<appointment>:24h:<start time>`. Retries, webhook replays and the reminder sweeper cannot send the same message twice. If an appointment is rescheduled, the old reminders are cancelled, and a reminder is only sent if the appointment is still confirmed for the same time.
- **Opt-out respected.** Patients with `whatsappOptIn = false` are skipped.
- **Retries.** Transient failures retry with backoff (when Redis/BullMQ is enabled). Staff can retry a `FAILED` message manually.

## What you need from Meta

1. A **Meta Business** account (business.facebook.com), ideally **business-verified**. Verification raises messaging limits and is required for a display name.
2. A **Meta developer app** of type *Business* (developers.facebook.com → My Apps → Create app) with the **WhatsApp** product added.
3. A **phone number** registered to WhatsApp Business Platform. It must not be in use on the WhatsApp or WhatsApp Business mobile apps. Meta's test number works for development, but only for up to 5 recipient numbers you verify.
4. A **permanent access token**: Business Settings → Users → **System users** → add a system user (Admin) → assign the app and the WhatsApp Business Account with *full control* → **Generate token** with the `whatsapp_business_messaging` and `whatsapp_business_management` permissions and **no expiry**. (The temporary token on the app dashboard expires in 24 hours. Don't use it for anything but a quick test.)
5. **Message templates** (WhatsApp Manager → Message templates), category **Utility**, language **English (en)**, with the exact names and variable counts in the table above. Example body for `appointment_confirmed_v1`:
   > Hi {{1}}, your {{2}} with {{3}} is confirmed for {{4}}. Reference: {{5}}. Reply here if you need to change it.

   Example body for `visit_request_alternatives_v1`:
   > Dear {{1}}, thank you for your request for {{2}} on {{3}} ({{4}}). We're sorry — the doctor's diary is already full at that time. We've listed the nearest available times for you; please choose the one that suits you best and it will be confirmed straight away: {{5}}. With apologies for the inconvenience — äesthetiq foundation

   For `appointment_reminder_v1`, add two **Quick reply** buttons: `Confirm` and `Reschedule`. Templates must be **approved** before they can be sent; approval usually takes minutes to a day.

## Configure Dental OS

In `.env` (API only):

```dotenv
WHATSAPP_PHONE_NUMBER_ID=      # WhatsApp → API Setup → "Phone number ID" (not the phone number itself)
WHATSAPP_ACCESS_TOKEN=         # permanent system-user token from step 4
WHATSAPP_API_VERSION=v21.0
WHATSAPP_APP_SECRET=           # App settings → Basic → App secret (verifies webhook signatures)
WHATSAPP_WEBHOOK_VERIFY_TOKEN= # any long random string you choose; enter the same value in Meta
```

Restart the API after editing `.env`.

## Webhook (delivery status + patient replies)

Meta must reach the API over **public HTTPS**:

- Production: `https://<your-api-domain>/api/v1/webhooks/whatsapp`
- Local testing: expose port 4000 with a tunnel (e.g. `cloudflared tunnel --url http://localhost:4000` or ngrok) and use `https://<tunnel-host>/api/v1/webhooks/whatsapp`.

In the Meta app: **WhatsApp → Configuration → Webhook → Edit**, enter that **Callback URL** and the **Verify token** (same as `WHATSAPP_WEBHOOK_VERIFY_TOKEN`), click *Verify and save*, then **subscribe** to the `messages` field.

## Test

1. Add your own mobile number as a test recipient (with the test number) or use the production number.
2. Register a patient with that mobile number, book an appointment, and approve it.
3. In **Admin → Communications**, the confirmation should go `QUEUED → SENT → DELIVERED` (→ `READ` once opened). A `FAILED` row shows Meta's error text. Common ones: *template not approved*, *recipient not in allowed list* (test number), *re-engagement required*.

## India-specific notes

- WhatsApp marketing/utility conversations are billed by Meta per conversation; utility templates sent within a customer-initiated 24-hour window are free.
- SMS fallback (MSG91) in India requires **DLT** registration of the sender ID and templates. That is configured separately via `MSG91_*`.
