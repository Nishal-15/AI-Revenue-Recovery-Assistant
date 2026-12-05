'use client';

import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';

type Topic = 'GENERAL' | 'EMERGENCY' | 'VIRTUAL_CONSULTATION' | 'PRICING' | 'FEEDBACK';

export function ContactForm({ topic = 'GENERAL', submitLabel = 'Send message', messagePlaceholder }: { topic?: Topic; submitLabel?: string; messagePlaceholder?: string }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [serverError, setServerError] = useState<string>();

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const utm = Object.fromEntries([...new URLSearchParams(location.search)].filter(([k]) => k.startsWith('utm_')).map(([k, v]) => [k.slice(4), v]));
    // Validation code (shared Zod schema) loads on first submit, keeping it out of the page's initial JS.
    const { contactSchema } = await import('@aesthetiq/shared');
    const parsed = contactSchema.safeParse({
      name: fd.get('name'),
      phone: String(fd.get('phone') ?? '').replace(/[\s-]/g, ''),
      email: fd.get('email') || undefined,
      message: fd.get('message'),
      topic,
      consentToContact: fd.get('consent') === 'on',
      utm: Object.keys(utm).length ? utm : undefined,
    });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    setServerError(undefined);
    setStatus('sending');
    try {
      await api.post('/contact', parsed.data);
      setStatus('sent');
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Could not send your message. Please call us instead.');
      setStatus('idle');
    }
  }

  if (status === 'sent') {
    return (
      <div role="status" className="flex flex-col items-start gap-4 rounded-3xl bg-mist-100 p-10">
        <CheckCircle2 className="size-10 text-mist-700" aria-hidden />
        <p className="font-display text-3xl text-ink-900">Thank you — we’ll be in touch shortly.</p>
        <p className="text-ink-500">Our concierge team responds within working hours, usually the same day.</p>
      </div>
    );
  }

  const aria = (k: string) => ({ 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': errors[k] ? `${k}-error` : undefined });
  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-5 sm:grid-cols-2">
      <Field label="Full name" htmlFor="name" error={errors.name}>
        <Input id="name" name="name" autoComplete="name" required {...aria('name')} />
      </Field>
      <Field label="Mobile number" htmlFor="phone" error={errors.phone} hint="With country code, e.g. +91 98200 00000">
        <Input id="phone" name="phone" type="tel" autoComplete="tel" inputMode="tel" placeholder="+91" required {...aria('phone')} />
      </Field>
      <Field label="Email (optional)" htmlFor="email" error={errors.email} className="sm:col-span-2">
        <Input id="email" name="email" type="email" autoComplete="email" {...aria('email')} />
      </Field>
      <Field label="How can we help?" htmlFor="message" error={errors.message} className="sm:col-span-2">
        <Textarea id="message" name="message" required placeholder={messagePlaceholder} {...aria('message')} />
      </Field>
      <div className="sm:col-span-2">
        <Checkbox id="consent" name="consent" label="I agree to be contacted about my enquiry by phone, WhatsApp, SMS or email, as described in the privacy policy." />
        {errors.consentToContact && (
          <p role="alert" className="mt-1 text-xs font-medium text-danger">
            {errors.consentToContact}
          </p>
        )}
      </div>
      {serverError && (
        <p role="alert" className="text-sm text-danger sm:col-span-2">
          {serverError}
        </p>
      )}
      <div className="sm:col-span-2">
        <Button type="submit" variant="ink" size="lg" loading={status === 'sending'}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
