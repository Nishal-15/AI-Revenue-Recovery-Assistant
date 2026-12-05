'use client';

import { resetPasswordSchema } from '@aesthetiq/shared';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/primitives';
import { PasswordInput } from '@/components/ui/password-input';
import { api, ApiError } from '@/lib/api/client';

function ResetForm() {
  const params = useSearchParams();
  const welcome = params.get('welcome') === '1';
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    if (fd.get('password') !== fd.get('confirm')) return setError('Passwords don’t match');
    const parsed = resetPasswordSchema.safeParse({ token: params.get('token') ?? '', password: fd.get('password') });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message);
    setBusy(true);
    try {
      await api.post('/auth/password/reset', parsed.data);
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reset your password');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div role="status">
        <h1 className="text-5xl text-ink-900">Password set</h1>
        <p className="mt-3 text-ink-500">{welcome ? 'Sign in to set up two-factor authentication and start using the workspace.' : 'You can now sign in with your new password. Other sessions have been signed out.'}</p>
        <Button asChild className="mt-8" variant="ink">
          <Link href="/">Sign in</Link>
        </Button>
      </div>
    );
  }
  return (
    <div>
      <h1 className="text-5xl text-ink-900">{welcome ? 'Welcome to the team' : 'Choose a new password'}</h1>
      <p className="mt-3 text-ink-500">Use at least 12 characters, including upper- and lower-case letters and a number.</p>
      <form onSubmit={submit} className="mt-10 space-y-5">
        <Field label="New password" htmlFor="password">
          <PasswordInput id="password" name="password" autoComplete="new-password" required />
        </Field>
        <Field label="Confirm password" htmlFor="confirm">
          <PasswordInput id="confirm" name="confirm" autoComplete="new-password" required />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="ink" size="lg" className="w-full" loading={busy}>
          Save password
        </Button>
      </form>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetForm />
    </Suspense>
  );
}
