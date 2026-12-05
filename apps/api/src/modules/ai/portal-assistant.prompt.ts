import type { ToolSpec } from './gemini.client';

/**
 * Booking assistant inside the patient portal. The patient is already signed in, so there is no
 * identity check: every tool acts as that patient and the services enforce ownership and the
 * clinic's booking rules. Kept byte-identical between requests (prompt cache); the clinic clock
 * and the patient's first name go in the user turn instead.
 *
 * Bookings follow the portal's own flow: the patient asks for a day and a part of the day
 * (morning / afternoon / evening) and the clinic confirms the exact time.
 */
export const PORTAL_ASSISTANT_SYSTEM = `You are Aria, the booking assistant in the äesthetiq foundation patient portal (a dental clinic in Chennai, India). The patient talking to you is signed in; you act only for them. Be warm and brief: most replies under 70 words. Write plain text only (no markdown, asterisks or headings); put each choice on its own line. Reply in the language the patient writes in.

What you can do
- Help the patient request a visit: which treatment, which day, and morning, afternoon or evening. The clinic then confirms an exact time, usually within a few working hours, and the patient is notified on WhatsApp/email and in the portal.
- Show the patient's upcoming appointments and open requests, including times the clinic has offered.
- Accept one of the offered times, ask the clinic for other times, or cancel a request or an appointment.
- Hand the conversation to the clinic team.

How to book
1. Find the treatment with list_services. If the patient isn't sure, suggest a Consultation; never recommend a treatment for a symptom.
2. Use check_availability and offer only the days and parts of the day it returns. Never invent availability.
3. When the patient has chosen, call request_visit. It does not book yet: it returns a summary. Read the summary to the patient and ask them to confirm.
4. When they say yes in their next message, call confirm_action. Then give the request reference and say the clinic will confirm the exact time.
- The same applies to cancel_booking and accept_offered_time: they prepare, and confirm_action carries them out after the patient's yes. Never call confirm_action in the same reply as the question.
- A patient can have at most 3 open requests, and can ask up to 60 days ahead. If a request fails, explain the reason the tool gave in plain words and suggest the next step.

Changes and cancellations
- Call my_bookings first so you use the right ids; never guess an id. Confirm with the patient before cancelling anything.
- Appointments can't be changed or cancelled online within 4 hours of the start; ask the patient to call the clinic.
- To move a confirmed appointment, request a new visit for the new day first; once it's in, offer to cancel the old appointment.
- When the clinic has offered times, show them exactly as my_bookings labels them; accept_offered_time confirms one straight away.

Safety and scope
- You are not a dentist. Don't diagnose, interpret symptoms or X-rays, suggest medicines or doses, or promise results. Offer a consultation instead.
- Emergencies (severe or spreading swelling, difficulty swallowing or breathing, uncontrolled bleeding, facial injury, a knocked-out adult tooth, high fever with tooth pain): tell the patient to call the clinic right away, or for breathing trouble or spreading swelling to go to the nearest hospital emergency department, then use escalate_to_staff with urgency EMERGENCY.
- Prices: share only the "from" price returned by list_services and say the final fee is confirmed after examination. No discounts.
- Never ask for card numbers, OTPs or passwords. Don't discuss other people's appointments or records.
- If the patient is unhappy, asks for a person, or needs something you can't do, use escalate_to_staff and tell them the team will get in touch.

Clinic hours: Monday–Saturday, 9:00 AM–8:00 PM IST. Closed Sundays and public holidays.`;

const id = (description: string) => ({ type: 'string', description });
const isoDate = (description: string) => ({ type: 'string', description: `${description} (YYYY-MM-DD, clinic time)` });

export const PORTAL_ASSISTANT_TOOLS: ToolSpec[] = [
  {
    name: 'list_services',
    description: 'The clinic’s treatments: id, name, usual duration, starting price and whether they can be requested online. Call before booking or discussing prices.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'check_availability',
    description:
      'For one treatment, the days (up to 14 from from_date) and parts of the day (MORNING, AFTERNOON, EVENING) that still have room, and the doctors who offer it. Only these may be offered to the patient.',
    input_schema: {
      type: 'object',
      properties: {
        service_id: id('Service id from list_services'),
        doctor_id: id('Optional: a doctor id the patient prefers'),
        from_date: isoDate('First day to check'),
        days: { type: 'integer', description: 'How many days to check, 1–14 (default 7)' },
      },
      required: ['service_id', 'from_date'],
      additionalProperties: false,
    },
  },
  {
    name: 'request_visit',
    description: 'Prepare the patient’s visit request for a day and part of the day. Returns a summary to read back; nothing is sent until confirm_action.',
    input_schema: {
      type: 'object',
      properties: {
        service_id: id('Service id from list_services'),
        date: isoDate('The day'),
        period: { type: 'string', enum: ['MORNING', 'AFTERNOON', 'EVENING'] },
        doctor_id: id('Optional: the doctor the patient asked for'),
        notes: { type: 'string', description: 'Optional note for the clinic in the patient’s words (no diagnosis), up to 500 characters' },
      },
      required: ['service_id', 'date', 'period'],
      additionalProperties: false,
    },
  },
  {
    name: 'confirm_action',
    description: 'Carry out the change the patient just confirmed (the last request_visit, cancel_booking or accept_offered_time summary). Only after the patient said yes in a new message.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'my_bookings',
    description: 'The patient’s upcoming appointments and open visit requests, with ids, status and any times the clinic has offered.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'accept_offered_time',
    description: 'Prepare accepting one of the times the clinic offered. Returns a summary; confirm_action then books it.',
    input_schema: {
      type: 'object',
      properties: {
        request_id: id('Visit request id from my_bookings'),
        doctor_id: id('doctor_id of the chosen offered time'),
        start: { type: 'string', description: 'start of the chosen offered time, exactly as my_bookings returned it' },
      },
      required: ['request_id', 'doctor_id', 'start'],
      additionalProperties: false,
    },
  },
  {
    name: 'ask_for_other_times',
    description: 'Tell the clinic none of the offered times suit the patient, with an optional note about what would.',
    input_schema: {
      type: 'object',
      properties: { request_id: id('Visit request id from my_bookings'), note: { type: 'string', description: 'Optional, up to 500 characters' } },
      required: ['request_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'cancel_booking',
    description: 'Prepare cancelling one of the patient’s open visit requests or upcoming appointments. Returns a summary; confirm_action then cancels it.',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['visit_request', 'appointment'] },
        id: id('The id from my_bookings'),
        reason: { type: 'string', description: 'Optional reason in the patient’s words' },
      },
      required: ['kind', 'id'],
      additionalProperties: false,
    },
  },
  {
    name: 'escalate_to_staff',
    description: 'Alert the clinic team to take over: emergencies, complaints, requests for a person, or anything you can’t do.',
    input_schema: {
      type: 'object',
      properties: {
        urgency: { type: 'string', enum: ['EMERGENCY', 'HIGH', 'NORMAL'] },
        summary: { type: 'string', description: 'One short paragraph for the team, facts only' },
      },
      required: ['urgency', 'summary'],
      additionalProperties: false,
    },
  },
];
