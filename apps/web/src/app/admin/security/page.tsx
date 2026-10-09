'use client';

import { ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PageTitle } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Card, Field, Input } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import type { PublicUser } from '@/lib/api/types';
import { useAuth } from '@/stores/auth-store';

/** TOTP enrolment — mandatory for every staff account before records are reachable. */
export default function SecurityPage() {
  const router = useRouter();
  const user = useAuth((s) => s.user)!;
  const [setup, setSetup] = useState<{ qrDataUrl: string; secret: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  if (user.mfaEnabled && !codes) {
    return (
      <>
        <PageTitle title="Security" />
        <Card className="flex max-w-xl items-start gap-4 p-6">
          <ShieldCheck className="size-6 text-[#006300]" />
          <div>
            <p className="font-semibold text-ink-900">Two-factor authentication is on</p>
            <p className="mt-1 text-sm text-ink-500">Lost your authenticator? Use a recovery code at sign-in, or ask an administrator to reset two-factor for your account.</p>
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageTitle title="Set up two-factor authentication" subtitle="Required for all clinic staff. Use Google Authenticator, Microsoft Authenticator, 1Password or any TOTP app." />
      <Card className="max-w-xl space-y-6 p-6">
        {codes ? (
          <>
            <p className="font-semibold text-ink-900">Save your recovery codes</p>
            <p className="text-sm text-ink-500">Each code works once if you lose your phone. Store them somewhere safe — they won’t be shown again.</p>
            <ul className="grid grid-cols-2 gap-2 rounded-xl bg-porcelain-100 p-4 font-mono text-sm">
              {codes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <Button variant="ink" onClick={() => router.replace('/admin')}>
              I’ve saved them — continue
            </Button>
          </>
        ) : !setup ? (
          <Button
            variant="ink"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                setSetup(await api.post('/auth/mfa/setup'));
              } catch (err) {
                setError(err instanceof ApiError ? err.message : 'Could not start setup');
              } finally {
                setBusy(false);
              }
            }}
          >
            Begin setup
          </Button>
        ) : (
          <form
            className="space-y-5"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(undefined);
              try {
                const r = await api.post<{ recoveryCodes: string[]; accessToken: string; user: PublicUser }>('/auth/mfa/enable', { code: String(new FormData(e.currentTarget).get('code')).trim() });
                useAuth.getState().setSession({ accessToken: r.accessToken, user: r.user });
                setCodes(r.recoveryCodes);
              } catch (err) {
                setError(err instanceof ApiError ? err.message : 'That code did not work');
              } finally {
                setBusy(false);
              }
            }}
          >
            <p className="text-sm text-ink-600">1. Scan this QR code with your authenticator app.</p>
            {setup.qrDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={setup.qrDataUrl} alt="QR code for your authenticator app" width={200} height={200} className="rounded-xl border border-ink-900/10" />
            ) : (
              <p className="text-xs text-ink-400">(QR rendered by the API in production)</p>
            )}
            <p className="text-xs text-ink-500">
              Can’t scan? Enter this key: <code className="rounded bg-porcelain-100 px-1.5 py-0.5 font-mono">{setup.secret}</code>
            </p>
            <Field label="2. Enter the 6-digit code shown in the app" htmlFor="code">
              <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="w-40 text-center font-mono text-xl tracking-[0.3em]" />
            </Field>
            {error && <p className="text-sm text-danger">{error}</p>}
            <Button type="submit" variant="ink" loading={busy}>
              Verify & enable
            </Button>
          </form>
        )}
      </Card>
    </>
  );
}
