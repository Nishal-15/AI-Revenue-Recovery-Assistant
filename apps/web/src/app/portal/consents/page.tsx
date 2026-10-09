'use client';

import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Card, Checkbox, Field, Input, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import { fmtDate } from '@/lib/utils';

interface Consents {
  signed: { id: string; signedAt: string; withdrawnAt?: string | null; template: { code: string; title: string; version: number } }[];
  pending: { id: string; code: string; title: string; required: boolean }[];
}

export default function MyConsents() {
  const qc = useQueryClient();
  const q = useApiQuery<Consents>(['me', 'consents'], '/me/consents');
  const [error, setError] = useState<string>();
  return (
    <>
      <h1 className="mb-2 text-4xl text-ink-900">Consent forms</h1>
      <p className="mb-8 text-ink-500">Review and sign forms electronically. Optional consents can be withdrawn at any time.</p>
      {q.isLoading && <Skeleton className="h-48" />}
      {q.data && (
        <div className="space-y-8">
          {q.data.pending.length > 0 && (
            <section className="space-y-4">
              <h2 className="font-sans text-sm font-semibold tracking-wider text-ink-500 uppercase">To review</h2>
              {q.data.pending.map((c) => (
                <Card key={c.id} className="p-6">
                  <div className="flex items-center gap-3">
                    <p className="font-medium text-ink-900">{c.title}</p>
                    <Badge tone={c.required ? 'warning' : 'neutral'}>{c.required ? 'Required' : 'Optional'}</Badge>
                  </div>
                  <form
                    className="mt-4 grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const fd = new FormData(e.currentTarget);
                      if (fd.get('agree') !== 'on') return setError('Please confirm you have read the form');
                      try {
                        await api.post('/me/consents', { templateId: c.id, signatureName: String(fd.get('name') ?? ''), agree: true });
                        await qc.invalidateQueries({ queryKey: ['me'] });
                      } catch (err) {
                        setError(err instanceof ApiError ? err.message : 'Could not sign');
                      }
                    }}
                  >
                    <div className="space-y-3">
                      <Checkbox id={`agree-${c.id}`} name="agree" label="I have read and understood this form." />
                      <Field label="Type your full name as your signature" htmlFor={`name-${c.id}`}>
                        <Input id={`name-${c.id}`} name="name" autoComplete="name" />
                      </Field>
                    </div>
                    <Button type="submit" variant="ink">
                      Sign
                    </Button>
                  </form>
                </Card>
              ))}
              {error && <p className="text-sm text-danger">{error}</p>}
            </section>
          )}
          <section>
            <h2 className="mb-4 font-sans text-sm font-semibold tracking-wider text-ink-500 uppercase">Signed</h2>
            <Card className="divide-y divide-ink-900/[0.05]">
              {q.data.signed.map((s) => (
                <div key={s.id} className="flex items-center gap-4 p-4 text-sm">
                  <CheckCircle2 className="size-5 text-[#006300]" />
                  <span className="flex-1 text-ink-800">
                    {s.template.title} <span className="text-xs text-ink-400">v{s.template.version}</span>
                  </span>
                  <span className="text-ink-500">{s.withdrawnAt ? `Withdrawn ${fmtDate(s.withdrawnAt)}` : `Signed ${fmtDate(s.signedAt)}`}</span>
                </div>
              ))}
            </Card>
          </section>
        </div>
      )}
    </>
  );
}
