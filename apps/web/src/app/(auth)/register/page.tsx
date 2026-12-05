'use client';

import { googleRegisterSchema, registerPatientSchema } from '@aesthetiq/shared';
import { BadgeCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { GoogleSignIn } from '@/components/auth/google-sign-in';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/primitives';
import { PasswordInput } from '@/components/ui/password-input';
import { api, ApiError } from '@/lib/api/client';
import type { LoginResult, SessionPayload } from '@/lib/api/types';
import { isDemo, websiteUrl } from '@/lib/site-config';
import { useAuth } from '@/stores/auth-store';

/** What Google told us, for pre-filling the form. The server reads the email from the signed token itself. */
interface GoogleDetails {
  credential: string;
  email: string;
  firstName: string;
  lastName: string;
}

/** Display-only decoding of the Google ID token (the API verifies the signature). */
function readGoogleToken(credential: string): Omit<GoogleDetails, 'credential'> {
  try {
    const part = credential.split('.')[1] ?? '';
    const bytes = Uint8Array.from(atob(part.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const json = JSON.parse(new TextDecoder().decode(bytes));
    return { email: String(json.email ?? ''), firstName: String(json.given_name ?? ''), lastName: String(json.family_name ?? '') };
  } catch {
    return { email: '', firstName: '', lastName: '' };
  }
}

export default function RegisterPage() {
  const router = useRouter();
  const setSession = useAuth((s) => s.setSession);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState<GoogleDetails>();

  const signedIn = (s: SessionPayload) => {
    setSession(s);
    router.replace('/portal?welcome=1');
  };

  /** Google first tries to sign in: an existing patient goes straight to the portal; a new one completes the form. */
  async function onGoogle(credential: string) {
    setServerError(undefined);
    setBusy(true);
    try {
      const r = await api.post<LoginResult>('/auth/google', { credential });
      if ('mfaRequired' in r) {
        setServerError('This Google address belongs to a staff account. Please sign in on the staff sign-in page.');
        return;
      }
      signedIn(r);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'GOOGLE_NO_ACCOUNT') {
        setErrors({});
        setGoogle({ credential, ...readGoogleToken(credential) });
      } else {
        setServerError(err instanceof ApiError ? err.message : 'Google sign-up didn’t work. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const common = {
      firstName: fd.get('firstName'),
      lastName: fd.get('lastName'),
      phone: String(fd.get('phone') ?? '').replace(/[\s-]/g, ''),
      dateOfBirth: fd.get('dateOfBirth'),
      gender: fd.get('gender'),
      acceptPrivacyPolicy: fd.get('privacy') === 'on',
      marketingOptIn: fd.get('marketing') === 'on',
    };
    const parsed = google
      ? googleRegisterSchema.safeParse({ ...common, credential: google.credential })
      : registerPatientSchema.safeParse({ ...common, email: fd.get('email'), password: fd.get('password') });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    setBusy(true);
    setServerError(undefined);
    try {
      const r = await api.post<LoginResult>(google ? '/auth/register/google' : '/auth/register', parsed.data);
      if ('mfaRequired' in r) setServerError('This address belongs to a staff account. Please sign in on the staff sign-in page.');
      else signedIn(r);
    } catch (err) {
      if (google && err instanceof ApiError && err.status === 401) {
        // Google's sign-in token is valid for about an hour.
        setGoogle(undefined);
        setServerError('Your Google sign-in timed out. Please click “Sign up with Google” again.');
      } else {
        setServerError(err instanceof ApiError ? err.message : 'Could not create your account.');
      }
    } finally {
      setBusy(false);
    }
  }

  const aria = (k: string) => ({ 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': errors[k] ? `${k}-error` : undefined });
  return (
    <div>
      <h1 className="text-5xl text-ink-900">Create your portal</h1>
      <p className="mt-3 text-ink-500">You’ll receive a unique Patient ID (AF-YYYY-NNNNNN) and secure access to your records.</p>

      {!google && !isDemo && (
        <div className="mt-8">
          <GoogleSignIn text="signup_with" divider={false} disabled={busy} onCredential={(c) => void onGoogle(c)} />
          <div className="mt-6 flex items-center gap-3 text-xs text-ink-400">
            <span className="h-px flex-1 bg-ink-900/10" />
            or sign up with your email
            <span className="h-px flex-1 bg-ink-900/10" />
          </div>
        </div>
      )}

      {google && (
        <p className="mt-8 flex items-start gap-2 rounded-2xl bg-mist-100 p-4 text-sm text-ink-700" role="status">
          <BadgeCheck className="mt-0.5 size-4 shrink-0 text-mist-700" aria-hidden />
          <span>
            Signing up with Google as <span className="font-medium text-ink-900">{google.email}</span>. Add your mobile number and date of birth to finish. You’ll sign in with Google, so there’s no password to remember.{' '}
            <button type="button" className="underline" onClick={() => setGoogle(undefined)}>
              Use a different method
            </button>
          </span>
        </p>
      )}

      <form key={google ? 'google' : 'email'} onSubmit={submit} noValidate className="mt-8 grid gap-5 sm:grid-cols-2">
        <Field label="First name" htmlFor="firstName" error={errors.firstName}>
          <Input id="firstName" name="firstName" autoComplete="given-name" defaultValue={google?.firstName} {...aria('firstName')} />
        </Field>
        <Field label="Last name" htmlFor="lastName" error={errors.lastName}>
          <Input id="lastName" name="lastName" autoComplete="family-name" defaultValue={google?.lastName} {...aria('lastName')} />
        </Field>
        {!google && (
          <Field label="Email" htmlFor="email" error={errors.email} className="sm:col-span-2">
            <Input id="email" name="email" type="email" autoComplete="email" {...aria('email')} />
          </Field>
        )}
        <Field label="Mobile number" htmlFor="phone" error={errors.phone} className="sm:col-span-2" hint="With country code, e.g. +91 98200 00000 — for appointment reminders on WhatsApp/SMS">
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
        {!google && (
          <Field label="Password" htmlFor="password" error={errors.password} className="sm:col-span-2" hint="12+ characters with upper- and lower-case letters and a number">
            <PasswordInput id="password" name="password" autoComplete="new-password" {...aria('password')} />
          </Field>
        )}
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
          {google ? 'Finish creating my account' : 'Create account'}
        </Button>
        <p className="text-sm text-ink-500 sm:col-span-2">
          Already registered? <Link href="/" className="font-semibold text-champagne-700">Sign in</Link>
        </p>
      </form>
    </div>
  );
}
