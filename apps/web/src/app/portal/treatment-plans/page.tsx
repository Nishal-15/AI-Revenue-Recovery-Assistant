'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { statusTone } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, Field, Input, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { TreatmentPlanDTO } from '@/lib/api/types';
import { fmtDate, inr, titleCase } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

export default function MyPlans() {
  const user = useAuth((s) => s.user)!;
  const qc = useQueryClient();
  const q = useApiQuery<TreatmentPlanDTO[]>(['me', 'plans'], `/patients/${user.patientId}/treatment-plans`);
  const [error, setError] = useState<string>();

  return (
    <>
      <h1 className="mb-2 text-4xl text-ink-900">Treatment plans</h1>
      <p className="mb-8 text-ink-500">Your plans, phases and estimates. Accepting a plan records your e-signature; you can ask questions before deciding.</p>
      {q.isLoading && <Skeleton className="h-60" />}
      {q.data?.length === 0 && <EmptyState title="No treatment plans yet" description="Plans appear here after your consultation." />}
      <div className="space-y-6">
        {q.data?.map((p) => {
          const phases = [...new Set(p.items.map((i) => i.phase))].sort();
          return (
            <Card key={p.id}>
              <CardHeader className="flex-row flex-wrap items-start justify-between gap-4">
                <div>
                  <CardTitle className="font-display text-2xl font-normal">{p.title}</CardTitle>
                  <p className="text-sm text-ink-500">
                    {p.doctor.title} {p.doctor.displayName} · {fmtDate(p.createdAt)}
                  </p>
                </div>
                <div className="text-right">
                  <Badge tone={statusTone(p.status)}>{p.status === 'PROPOSED' ? 'Awaiting your decision' : titleCase(p.status)}</Badge>
                  <p className="mt-2 text-2xl font-semibold text-ink-900">{inr(p.estimateTotalPaise)}</p>
                  <p className="text-xs text-ink-400">Estimate incl. applicable GST</p>
                </div>
              </CardHeader>
              <CardContent>
                {p.notes && <p className="mb-4 rounded-xl bg-porcelain-100 p-4 text-sm text-ink-600">{p.notes}</p>}
                {phases.map((ph) => (
                  <div key={ph} className="mb-4">
                    <p className="mb-2 text-xs font-semibold tracking-wider text-champagne-700 uppercase">Phase {ph}</p>
                    <ul className="divide-y divide-ink-900/[0.05] rounded-xl border border-ink-900/[0.06]">
                      {p.items.filter((i) => i.phase === ph).map((i) => (
                        <li key={i.id} className="flex items-center justify-between gap-4 p-3 text-sm">
                          <span className="text-ink-800">
                            {i.service.name}
                            {i.teeth.length > 0 && <span className="text-ink-400"> · tooth {i.teeth.join(', ')}</span>}
                          </span>
                          <span className="flex items-center gap-3">
                            <span>{inr(i.unitPricePaise * i.quantity - i.discountPaise)}</span>
                            <Badge tone={i.status === 'DONE' ? 'success' : 'neutral'}>{i.status === 'DONE' ? 'Completed' : titleCase(i.status)}</Badge>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {p.status === 'PROPOSED' && (
                  <form
                    className="mt-6 flex flex-wrap items-end gap-3 rounded-2xl bg-champagne-200/30 p-5"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const signature = String(new FormData(e.currentTarget).get('signature') ?? '').trim();
                      if (signature.length < 2) return setError('Type your full name to sign');
                      try {
                        await api.post(`/treatment-plans/${p.id}/accept`, { signature });
                        await qc.invalidateQueries({ queryKey: ['me'] });
                      } catch (err) {
                        setError(err instanceof ApiError ? err.message : 'Could not accept');
                      }
                    }}
                  >
                    <Field label="Type your full name to accept this plan" htmlFor={`sig-${p.id}`} className="min-w-64 flex-1">
                      <Input id={`sig-${p.id}`} name="signature" autoComplete="name" />
                    </Field>
                    <Button type="submit" variant="ink">
                      Accept plan
                    </Button>
                    {error && <p className="w-full text-sm text-danger">{error}</p>}
                  </form>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </>
  );
}
