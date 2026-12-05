/**
 * Message templates for every channel.
 *
 * WhatsApp: business-initiated messages must use templates pre-approved in Meta
 * Business Manager — `name` below must match the approved template and the
 * params are positional {{1}}, {{2}} …
 * SMS (India): every template must be DLT-registered; MSG91 flow ids are read
 * from env MSG91_FLOW_<KEY>.
 * Email: never contains clinical details — prescriptions/reports link to the
 * authenticated patient portal instead of attaching PHI.
 */
import type { NotificationChannel } from '@aesthetiq/shared';
import { env } from '../../config/env';

export type TemplateData = Record<string, string>;

export const TEMPLATE_KEYS = [
  'appointment_requested',
  'appointment_admin_alert',
  'visit_request_received',
  'visit_request_alternatives',
  'visit_request_declined',
  'appointment_confirmed',
  'appointment_rejected',
  'appointment_rescheduled',
  'appointment_cancelled',
  'appointment_reminder',
  'doctor_reminder',
  'doctor_daily_schedule',
  'review_scheduled',
  'review_reminder',
  'payment_receipt',
  'invoice_issued',
  'prescription_issued',
  'report_shared',
  'password_reset',
  'login_code',
  'security_mfa_enabled',
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

interface TemplateDef {
  whatsapp?: { name: string; language: string; params: (d: TemplateData) => string[]; quickReply?: boolean };
  sms?: { text: (d: TemplateData) => string };
  email?: { subject: (d: TemplateData) => string; text: (d: TemplateData) => string };
}

/** Which channels each event uses (filtered later by the patient's opt-ins). */
export const CHANNEL_MATRIX: Record<TemplateKey, NotificationChannel[]> = {
  appointment_requested: ['WHATSAPP', 'EMAIL'],
  appointment_admin_alert: ['EMAIL', 'IN_APP'],
  visit_request_received: ['WHATSAPP', 'EMAIL'],
  visit_request_alternatives: ['WHATSAPP', 'SMS', 'EMAIL'],
  visit_request_declined: ['WHATSAPP', 'EMAIL'],
  appointment_confirmed: ['WHATSAPP', 'SMS', 'EMAIL'],
  appointment_rejected: ['WHATSAPP', 'SMS', 'EMAIL'],
  appointment_rescheduled: ['WHATSAPP', 'SMS', 'EMAIL'],
  appointment_cancelled: ['WHATSAPP', 'SMS', 'EMAIL'],
  appointment_reminder: ['WHATSAPP', 'SMS', 'EMAIL'],
  doctor_reminder: ['WHATSAPP', 'EMAIL'],
  doctor_daily_schedule: ['WHATSAPP', 'EMAIL'],
  review_scheduled: ['WHATSAPP', 'EMAIL'],
  review_reminder: ['WHATSAPP', 'SMS', 'EMAIL'],
  payment_receipt: ['WHATSAPP', 'EMAIL'],
  invoice_issued: ['EMAIL'],
  prescription_issued: ['EMAIL'],
  report_shared: ['EMAIL'],
  password_reset: ['EMAIL'],
  login_code: ['EMAIL', 'SMS'],
  security_mfa_enabled: ['EMAIL'],
};

export const TEMPLATES: Record<TemplateKey, TemplateDef> = {
  appointment_requested: {
    whatsapp: {
      name: 'appointment_requested_v1',
      language: 'en',
      params: (d) => [d.firstName, d.service, d.when, d.reference],
    },
    email: {
      subject: (d) => `We've received your request · ${d.reference}`,
      text: (d) =>
        `Dear ${d.firstName},\n\nThank you for choosing äesthetiq foundation. We've received your request for ${d.service} with ${d.doctor} on ${d.when}.\n\nOur concierge team will confirm your appointment shortly. Reference: ${d.reference}.`,
    },
  },
  appointment_admin_alert: {
    email: {
      subject: (d) => `New booking request · ${d.service} · ${d.when}`,
      text: (d) =>
        `A new appointment request needs approval.\n\nService: ${d.service}\nDoctor: ${d.doctor}\nWhen: ${d.when}\nSource: ${d.source}\nNo-show risk: ${d.risk}\n\nReview: ${d.link}`,
    },
  },
  /*
   * Visit requests (patient picks a day + morning/afternoon/evening).
   * Data: firstName, service, day ("Tue 14 Oct"), period ("morning"), reference, link,
   *       options (one per line, alternatives only), message (optional personal note).
   */
  visit_request_received: {
    whatsapp: {
      name: 'visit_request_received_v1',
      language: 'en',
      params: (d) => [d.firstName, d.service, d.day, d.period, d.reference],
    },
    email: {
      subject: (d) => `We've received your request · ${d.reference}`,
      text: (d) =>
        `Dear ${d.firstName},\n\nThank you for choosing äesthetiq foundation. We've received your request for ${d.service} on ${d.day} (${d.period}).\n\nOur team is checking the doctor's diary and will confirm an exact time with you shortly — usually within a few working hours.\n\nReference: ${d.reference}\nYou can follow your request here: ${d.link}\n\nWarm regards,\nThe äesthetiq foundation team`,
    },
  },
  visit_request_alternatives: {
    whatsapp: {
      name: 'visit_request_alternatives_v1',
      language: 'en',
      params: (d) => [d.firstName, d.service, d.day, d.period, d.link],
    },
    sms: {
      text: (d) =>
        `aesthetiq: Hi ${d.firstName}, we're sorry, the doctor is fully booked on ${d.day} (${d.period}). Please choose another available time here: ${d.link}`,
    },
    email: {
      subject: (d) => `Other times for your ${d.service} · ${d.reference}`,
      text: (d) =>
        `Dear ${d.firstName},\n\nThank you for your request for ${d.service} on ${d.day} (${d.period}). We're sorry — the doctor's diary is already full at that time, and we didn't want to keep you waiting.\n\nThese times are currently available:\n${d.options}\n\n${d.message ? `A note from our team: ${d.message}\n\n` : ''}Please choose the one that suits you best in your patient portal and it will be confirmed straight away: ${d.link}\nIf none of these work, just let us know there and we'll find another time.\n\nWith apologies for the inconvenience, and warm regards,\nThe äesthetiq foundation team`,
    },
  },
  visit_request_declined: {
    whatsapp: {
      name: 'visit_request_declined_v1',
      language: 'en',
      params: (d) => [d.firstName, d.service, d.day, d.link],
    },
    email: {
      subject: () => 'About your appointment request',
      text: (d) =>
        `Dear ${d.firstName},\n\nThank you for your request for ${d.service} on ${d.day}. Unfortunately we're unable to arrange this visit.${d.message ? `\n\nA note from our team: ${d.message}` : ''}\n\nWe'd be glad to help you find another option — you can send a new request any time here: ${d.link}, or simply reply to this message.\n\nWarm regards,\nThe äesthetiq foundation team`,
    },
  },
  appointment_confirmed: {
    whatsapp: {
      name: 'appointment_confirmed_v1',
      language: 'en',
      params: (d) => [d.firstName, d.service, d.doctor, d.when, d.reference],
    },
    sms: {
      text: (d) =>
        `aesthetiq: Hi ${d.firstName}, your ${d.service} with ${d.doctor} is confirmed for ${d.when}. Ref ${d.reference}. Reschedule: ${d.link}`,
    },
    email: {
      subject: (d) => `Confirmed · ${d.service} on ${d.when}`,
      text: (d) =>
        `Dear ${d.firstName},\n\nYour appointment is confirmed.\n\n${d.service} with ${d.doctor}\n${d.when}\n${d.location}\n\nReference: ${d.reference}\nManage your booking: ${d.link}\n\nPlease arrive 10 minutes early. We look forward to welcoming you.`,
    },
  },
  appointment_rejected: {
    whatsapp: {
      name: 'appointment_unavailable_v1',
      language: 'en',
      params: (d) => [d.firstName, d.when, d.link],
    },
    sms: {
      text: (d) =>
        `aesthetiq: Hi ${d.firstName}, we're unable to confirm ${d.when}. Please choose another time: ${d.link}`,
    },
    email: {
      subject: () => `About your appointment request`,
      text: (d) =>
        `Dear ${d.firstName},\n\nUnfortunately we can't confirm your requested time (${d.when}). ${d.reason ? `Note from our team: ${d.reason}\n\n` : ''}Please pick another time that suits you: ${d.link}`,
    },
  },
  appointment_rescheduled: {
    whatsapp: {
      name: 'appointment_rescheduled_v1',
      language: 'en',
      params: (d) => [d.firstName, d.service, d.when, d.reference],
    },
    sms: { text: (d) => `aesthetiq: Your ${d.service} is now on ${d.when}. Ref ${d.reference}.` },
    email: {
      subject: (d) => `Rescheduled · ${d.service} on ${d.when}`,
      text: (d) => `Dear ${d.firstName},\n\nYour appointment has moved to ${d.when} with ${d.doctor}. Reference: ${d.reference}.\n\nManage: ${d.link}`,
    },
  },
  appointment_cancelled: {
    whatsapp: { name: 'appointment_cancelled_v1', language: 'en', params: (d) => [d.firstName, d.when, d.link] },
    sms: { text: (d) => `aesthetiq: Your appointment on ${d.when} has been cancelled. Book again: ${d.link}` },
    email: {
      subject: () => 'Your appointment has been cancelled',
      text: (d) => `Dear ${d.firstName},\n\nYour appointment on ${d.when} has been cancelled. ${d.reason ?? ''}\n\nBook again any time: ${d.link}`,
    },
  },
  /*
   * Patient reminder (default 16 h before the confirmed time). d.when is computed in clinic time:
   * "today at 10:00 am", "tomorrow at 10:00 am" or "on Mon, 20 Oct at 10:00 am".
   */
  appointment_reminder: {
    whatsapp: {
      name: 'appointment_reminder_v2',
      language: 'en',
      params: (d) => [d.firstName, d.when, d.service, d.doctor],
      quickReply: true, // buttons: "Confirm" / "Reschedule"
    },
    sms: {
      text: (d) => `aesthetiq: Hello ${d.firstName}, a reminder that your appointment is ${d.when}. Please contact the clinic${d.phone ? ` on ${d.phone}` : ''} if you need assistance.`,
    },
    email: {
      subject: (d) => `Reminder: your appointment ${d.when}`,
      text: (d) =>
        `Hello ${d.firstName},\n\nThis is a reminder that your appointment at äesthetiq foundation is scheduled ${d.when}.\n\n${d.service} with ${d.doctor}\n${d.location}\n\nPlease contact the clinic${d.phone ? ` on ${d.phone}` : ''} if you need assistance or would like to reschedule: ${d.link}\n\nThank you.`,
    },
  },
  /* Doctor reminder (same lead time). No clinical details. */
  doctor_reminder: {
    whatsapp: {
      name: 'doctor_appointment_reminder_v1',
      language: 'en',
      params: (d) => [d.doctor, d.patient, d.patientCode, d.when, d.service],
    },
    email: {
      subject: (d) => `Upcoming: ${d.patient} ${d.when}`,
      text: (d) => `${d.doctor},\n\nUpcoming appointment ${d.when}:\n${d.patient} (${d.patientCode}) — ${d.service}\n\nYour schedule: ${d.link}`,
    },
  },
  /* Doctor's daily summary. WhatsApp params can't contain line breaks, so the list is joined with "; ". */
  doctor_daily_schedule: {
    whatsapp: {
      name: 'doctor_daily_schedule_v1',
      language: 'en',
      params: (d) => [d.doctor, d.date, d.count, d.summary],
    },
    email: {
      subject: (d) => `Your schedule for ${d.date}: ${d.count} patient${d.count === '1' ? '' : 's'}`,
      text: (d) => `${d.doctor},\n\nYour appointments for ${d.date}:\n\n${d.lines}\n\nOpen your schedule: ${d.link}`,
    },
  },
  /* A follow-up review date set by the clinic. d.when: "tomorrow", "on Mon, 20 Oct" (+ part of day). */
  review_scheduled: {
    whatsapp: { name: 'review_scheduled_v1', language: 'en', params: (d) => [d.firstName, d.purpose, d.when, d.doctor] },
    email: {
      subject: (d) => `Your review is scheduled ${d.when}`,
      text: (d) =>
        `Hello ${d.firstName},\n\nYour ${d.purpose.toLowerCase()} with ${d.doctor} is scheduled ${d.when}.\n\nYou can set a reminder for it in your patient portal: ${d.link}\n\nPlease contact the clinic${d.phone ? ` on ${d.phone}` : ''} if you need to change it.\n\nThank you.`,
    },
  },
  /* The reminder time the patient chose for their review. */
  review_reminder: {
    whatsapp: { name: 'review_reminder_v1', language: 'en', params: (d) => [d.firstName, d.when, d.purpose, d.doctor] },
    sms: { text: (d) => `aesthetiq: Hello ${d.firstName}, a reminder that your review with ${d.doctor} is ${d.when}. Please contact the clinic${d.phone ? ` on ${d.phone}` : ''} if you need to change it.` },
    email: {
      subject: (d) => `Reminder: your review ${d.when}`,
      text: (d) =>
        `Hello ${d.firstName},\n\nThis is the reminder you asked for: your ${d.purpose.toLowerCase()} with ${d.doctor} is ${d.when}.\n\nPlease contact the clinic${d.phone ? ` on ${d.phone}` : ''} if you need to change it: ${d.link}\n\nThank you.`,
    },
  },
  payment_receipt: {
    whatsapp: { name: 'payment_receipt_v1', language: 'en', params: (d) => [d.firstName, d.amount, d.invoice, d.link] },
    email: {
      subject: (d) => `Payment received · ${d.amount}`,
      text: (d) => `Dear ${d.firstName},\n\nThank you — we've received ${d.amount} towards invoice ${d.invoice}. Please ask at reception if you'd like a printed receipt.`,
    },
  },
  invoice_issued: {
    email: {
      subject: (d) => `Your invoice ${d.invoice}`,
      text: (d) => `Dear ${d.firstName},\n\nYour invoice ${d.invoice} for ${d.amount} is ready. You can pay at the clinic, or ask us for a copy of the invoice.`,
    },
  },
  prescription_issued: {
    email: {
      subject: () => 'Your prescription is ready',
      text: (d) => `Dear ${d.firstName},\n\n${d.doctor} has issued a prescription for you. For your privacy it isn't sent by email — please collect it at the clinic or ask us for a copy.`,
    },
  },
  report_shared: {
    email: {
      subject: () => 'A new report is available',
      text: (d) => `Dear ${d.firstName},\n\nA new ${d.kind} has been added to your records at the clinic. For your privacy it isn't sent by email — please ask us if you'd like a copy.`,
    },
  },
  login_code: {
    sms: { text: (d) => `aesthetiq: ${d.code} is your Dental OS sign-in code. It expires in ${d.minutes} minutes. Never share it with anyone.` },
    email: {
      subject: (d) => `${d.code} is your Dental OS sign-in code`,
      text: (d) =>
        `Dear ${d.firstName},\n\nYour sign-in code is: ${d.code}\n\nIt expires in ${d.minutes} minutes and can be used once. If you didn't try to sign in, change your password and tell your administrator.\n\näesthetiq foundation · Dental OS`,
    },
  },
  password_reset: {
    email: {
      subject: () => 'Reset your äesthetiq password',
      text: (d) => `Hello ${d.firstName},\n\nUse this link within 30 minutes to set a new password: ${d.link}\n\nIf you didn't request this, you can ignore this email — your password won't change.`,
    },
  },
  security_mfa_enabled: {
    email: {
      subject: () => 'Two-factor authentication enabled',
      text: (d) => `Hello ${d.firstName},\n\nTwo-factor authentication was enabled on your account at ${d.when} from ${d.ip}. If this wasn't you, contact the clinic administrator immediately.`,
    },
  },
};

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Minimal, inline-styled, dark-mode-safe email shell in the brand palette. */
export function renderEmailHtml(subject: string, text: string, clinic = { website: env().WEBSITE_URL, address: env().CLINIC_ADDRESS, phone: env().CLINIC_PHONE }): string {
  const logo = `${clinic.website.replace(/\/$/, '')}/brand/logo-mark.png`;
  const contact = [clinic.address, clinic.phone].filter(Boolean).map(escapeHtml).join(' · ');
  const paragraphs = escapeHtml(text)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px;line-height:1.6">${p.replace(/\n/g, '<br>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#8a6a35">$1</a>')}</p>`)
    .join('');
  return `<!doctype html><html><body style="margin:0;background:#f6f3ee;font-family:Helvetica,Arial,sans-serif;color:#151a24">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden">
<tr><td style="background:#0d1320;padding:24px 32px;color:#e9dcc3;font-family:Georgia,serif;font-size:22px;letter-spacing:.5px"><img src="${logo}" alt="" width="40" height="40" style="vertical-align:middle;background:#ffffff;border-radius:10px;padding:3px;margin-right:12px">äesthetiq <span style="color:#b8935a">foundation</span></td></tr>
<tr><td style="padding:32px;font-size:15px"><h1 style="font-family:Georgia,serif;font-weight:normal;font-size:22px;margin:0 0 20px">${escapeHtml(subject)}</h1>${paragraphs}</td></tr>
<tr><td style="padding:20px 32px;background:#faf8f4;font-size:12px;color:#6b7280">${contact ? `äesthetiq foundation · ${contact}<br>` : ''}This message was sent by äesthetiq foundation. It may contain confidential information intended only for the recipient.</td></tr>
</table></td></tr></table></body></html>`;
}
