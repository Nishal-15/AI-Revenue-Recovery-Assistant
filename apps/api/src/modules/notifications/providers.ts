import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { Injectable, Logger } from '@nestjs/common';
import type { NotificationChannel } from '@aesthetiq/shared';
import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../../config/env';
import { renderEmailHtml, TEMPLATES, type TemplateData, type TemplateKey } from './templates';

export interface SendResult {
  provider: string;
  messageId?: string;
  /** true when nothing was actually sent (dry-run / provider not configured) */
  skipped?: boolean;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

const mask = (to: string) => (to.includes('@') ? to.replace(/^(.).*(@.*)$/, '$1***$2') : `***${to.slice(-4)}`);

async function postJson(url: string, body: unknown, headers: Record<string, string>) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new ProviderError(`HTTP ${res.status}: ${text.slice(0, 300)}`, res.status >= 500 || res.status === 429);
  }
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

/** Meta WhatsApp Business Cloud API — template messages. */
@Injectable()
export class WhatsAppProvider {
  private readonly logger = new Logger('WhatsApp');

  async send(to: string, key: TemplateKey, data: TemplateData): Promise<SendResult> {
    const tpl = TEMPLATES[key].whatsapp;
    if (!tpl) throw new ProviderError(`No WhatsApp template for ${key}`, false);
    const e = env();
    if (e.NOTIFICATIONS_DRY_RUN || !e.WHATSAPP_ACCESS_TOKEN || !e.WHATSAPP_PHONE_NUMBER_ID) {
      this.logger.log(`[dry-run] ${tpl.name} → ${mask(to)}`);
      return { provider: 'whatsapp', skipped: true };
    }
    const components: Record<string, unknown>[] = [
      { type: 'body', parameters: tpl.params(data).map((text) => ({ type: 'text', text })) },
    ];
    if (tpl.quickReply && data.appointmentId) {
      components.push(
        { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: `CONFIRM:${data.appointmentId}` }] },
        { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: `RESCHEDULE:${data.appointmentId}` }] },
      );
    }
    const json = await postJson(
      `https://graph.facebook.com/${e.WHATSAPP_API_VERSION}/${e.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        messaging_product: 'whatsapp',
        to: to.replace(/^\+/, ''),
        type: 'template',
        template: { name: tpl.name, language: { code: tpl.language }, components },
      },
      { authorization: `Bearer ${e.WHATSAPP_ACCESS_TOKEN}` },
    );
    const messages = json.messages as { id: string }[] | undefined;
    return { provider: 'whatsapp', messageId: messages?.[0]?.id };
  }
}

/** SMS via MSG91 (India, DLT flows) or Twilio. */
@Injectable()
export class SmsProvider {
  private readonly logger = new Logger('SMS');

  async send(to: string, key: TemplateKey, data: TemplateData): Promise<SendResult> {
    const tpl = TEMPLATES[key].sms;
    if (!tpl) throw new ProviderError(`No SMS template for ${key}`, false);
    const e = env();
    if (e.NOTIFICATIONS_DRY_RUN || e.SMS_PROVIDER === 'console') {
      this.logger.log(`[dry-run] ${key} → ${mask(to)}: ${tpl.text(data)}`);
      return { provider: 'console', skipped: true };
    }
    if (e.SMS_PROVIDER === 'msg91') {
      const flowId = process.env[`MSG91_FLOW_${key.toUpperCase()}`];
      if (!e.MSG91_AUTH_KEY || !flowId) throw new ProviderError(`MSG91 flow for ${key} not configured`, false);
      const json = await postJson(
        'https://control.msg91.com/api/v5/flow/',
        { template_id: flowId, short_url: '0', recipients: [{ mobiles: to.replace(/^\+/, ''), ...data }] },
        { authkey: e.MSG91_AUTH_KEY },
      );
      return { provider: 'msg91', messageId: typeof json.message === 'string' ? json.message : undefined };
    }
    if (!e.TWILIO_ACCOUNT_SID || !e.TWILIO_AUTH_TOKEN || !e.TWILIO_FROM) {
      throw new ProviderError('Twilio not configured', false);
    }
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${e.TWILIO_ACCOUNT_SID}/Messages.json`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${e.TWILIO_ACCOUNT_SID}:${e.TWILIO_AUTH_TOKEN}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: to, From: e.TWILIO_FROM, Body: tpl.text(data) }),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json()) as { sid?: string; message?: string };
    if (!res.ok) throw new ProviderError(`Twilio ${res.status}: ${json.message}`, res.status >= 500 || res.status === 429);
    return { provider: 'twilio', messageId: json.sid };
  }
}

/** Email via Amazon SES v2 (production) or SMTP (Mailpit locally). */
@Injectable()
export class EmailProvider {
  private readonly logger = new Logger('Email');
  private ses?: SESv2Client;
  private smtp?: Transporter;

  async send(to: string, key: TemplateKey, data: TemplateData): Promise<SendResult> {
    const tpl = TEMPLATES[key].email;
    if (!tpl) throw new ProviderError(`No email template for ${key}`, false);
    const e = env();
    const subject = tpl.subject(data);
    const text = tpl.text(data);
    if (e.NOTIFICATIONS_DRY_RUN || e.EMAIL_PROVIDER === 'console') {
      this.logger.log(`[dry-run] "${subject}" → ${mask(to)}`);
      // Development only (production refuses console/dry-run email): show the link the email would carry,
      // so password resets and staff invites can be completed without an email service.
      if (e.NODE_ENV !== 'production' && typeof data.link === 'string') this.logger.warn(`[DEV ONLY — email not sent] Link in that email: ${data.link}`);
      return { provider: 'console', skipped: true };
    }
    const html = renderEmailHtml(subject, text);
    if (e.EMAIL_PROVIDER === 'ses') {
      this.ses ??= new SESv2Client({ region: e.S3_REGION });
      const out = await this.ses.send(
        new SendEmailCommand({
          FromEmailAddress: e.EMAIL_FROM,
          Destination: { ToAddresses: [to] },
          Content: { Simple: { Subject: { Data: subject }, Body: { Text: { Data: text }, Html: { Data: html } } } },
        }),
      );
      return { provider: 'ses', messageId: out.MessageId };
    }
    this.smtp ??= nodemailer.createTransport(e.SMTP_URL);
    const info = await this.smtp.sendMail({ from: e.EMAIL_FROM, to, subject, text, html });
    return { provider: 'smtp', messageId: info.messageId };
  }
}

@Injectable()
export class ChannelRouter {
  constructor(
    private readonly whatsapp: WhatsAppProvider,
    private readonly sms: SmsProvider,
    private readonly email: EmailProvider,
  ) {}

  send(channel: NotificationChannel, to: string, key: TemplateKey, data: TemplateData): Promise<SendResult> {
    switch (channel) {
      case 'WHATSAPP':
        return this.whatsapp.send(to, key, data);
      case 'SMS':
        return this.sms.send(to, key, data);
      case 'EMAIL':
        return this.email.send(to, key, data);
      case 'IN_APP':
        return Promise.resolve({ provider: 'in-app' });
    }
  }
}
