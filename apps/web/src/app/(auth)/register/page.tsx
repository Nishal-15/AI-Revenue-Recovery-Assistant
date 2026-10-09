'use client';

import { registerPatientSchema } from '@aesthetiq/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import type { SessionPayload } from '@/lib/api/types';
import { websiteUrl } from '@/lib/site-config';
import { useAuth } from '@/stores/auth-store';

export default function RegisterPage() {
  const router = useRouter();
  const setSession = useAuth((s) => s.setSession);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const parsed = registerPatientSchema.safeParse({
      firstName: fd.get('firstName'),
      lastName: fd.get('lastName'),
      email: fd.get('email'),
      phone: String(fd.get('phone') ?? '').replace(/[\s-]/g, ''),
      dateOfBirth: fd.get('dateOfBirth'),
      gender: fd.get('gender'),
      password: fd.get('password'),
      acceptPrivacyPolicy: fd.get('privacy') === 'on',
      marketingOptIn: fd.get('marketing') === 'on',
    });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    setBusy(true);
    setServerError(undefined);
    try {
      const s = await api.post<SessionPayload>('/auth/register', parsed.data);
      setSession(s);
      router.replace('/portal?welcome=1');
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Could not create your account.');
    } finally {
      setBusy(false);
    }
  }

  const aria = (k: string) => ({ 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': errors[k] ? `${k}-error` : undefined });
  return (
    <div>
      <h1 className="text-5xl text-ink-900">Create your portal</h1>
      <p className="mt-3 text-ink-500">You’ll receive a unique Patient ID (AF-YYYY-NNNNNN) and secure access to your records.</p>
      <form onSubmit={submit} noValidate className="mt-10 grid gap-5 sm:grid-cols-2">
        <Field label="First name" htmlFor="firstName" error={errors.firstName}>
          <Input id="firstName" name="firstName" autoComplete="given-name" {...aria('firstName')} />
        </Field>
        <Field label="Last name" htmlFor="lastName" error={errors.lastName}>
          <Input id="lastName" name="lastName" autoComplete="family-name" {...aria('lastName')} />
        </Field>
        <Field label="Email" htmlFor="email" error={errors.email} className="sm:col-span-2">
          <Input id="email" name="email" type="email" autoComplete="email" {...aria('email')} />
        </Field>
        <Field label="Mobile number" htmlFor="phone" error={errors.phone} className="sm:col-span-2" hint="With country code, e.g. +91 98200 00000">
          <Input id="phone" name="phone" type="tel" autoComplete="tel" {...aria('phone')} />
        </Field>
        <Field label="Date of birth" htmlFor="dateOfBirth" error={errors.dateOfBirth}>
          <Input id="dateOfBirth" name="dateOfBirth" type="date" autoComplete="bday" {...aria('dateOfBirth')} />
        </Field>
        <Field label="Gender" htmlFor="gender">
          <Select id="gender" name="gender" defaultValue="UNDISCLOSED">
            <option value="FEMALE">Female</option>
            <option value="MALE">Male</option>
            <option value="OTHER">Other</option>
            <option value="UNDISCLOSED">Prefer not to say</option>
          </Select>
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password} className="sm:col-span-2" hint="12+ characters with upper- and lower-case letters and a number">
          <Input id="password" name="password" type="password" autoComplete="new-password" {...aria('password')} />
        </Field>
        <div className="space-y-3 sm:col-span-2">
          <Checkbox id="privacy" name="privacy" label={<>I have read the <a href={`${websiteUrl}/privacy-policy`} target="_blank" rel="noreferrer" className="underline">privacy notice</a> and consent to the processing of my health data for my care.</>} />
          {errors.acceptPrivacyPolicy && (
            <p role="alert" className="text-xs font-medium text-danger">
              {errors.acceptPrivacyPolicy}
            </p>
          )}
          <Checkbox id="marketing" name="marketing" label="Send me occasional care tips and clinic news (optional)." />
        </div>
        {serverError && (
          <p role="alert" className="text-sm text-danger sm:col-span-2">
            {serverError}
          </p>
        )}
        <Button type="submit" variant="ink" size="lg" className="sm:col-span-2" loading={busy}>
          Create account
        </Button>
        <p className="text-sm text-ink-500 sm:col-span-2">
          Already registered? <Link href="/" className="font-semibold text-champagne-700">Sign in</Link>
        </p>
      </form>
    </div>
  );
}
