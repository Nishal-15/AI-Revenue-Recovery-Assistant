'use client';

import { Download, Pill } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { PrescriptionDTO } from '@/lib/api/types';
import { isDemo } from '@/lib/site-config';
import { fmtDate } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

export default function MyPrescriptions() {
  const user = useAuth((s) => s.user)!;
  const q = useApiQuery<PrescriptionDTO[]>(['me', 'rx'], `/patients/${user.patientId}/prescriptions`);
  return (
    <>
      <h1 className="mb-8 text-4xl text-ink-900">Prescriptions</h1>
      {q.isLoading && <Skeleton className="h-48" />}
      {q.data?.length === 0 && <EmptyState title="No prescriptions" />}
      <div className="grid gap-4 md:grid-cols-2">
        {q.data?.map((rx) => (
          <Card key={rx.id} className="p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="flex items-center gap-2 font-medium text-ink-900">
                  <Pill className="size-4 text-champagne-600" /> {fmtDate(rx.issuedAt)}
                </p>
                <p className="text-sm text-ink-500">
                  {rx.doctor.title} {rx.doctor.displayName}
                </p>
              </div>
              {rx.fileId && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const r = await api.get<{ url: string }>(`/files/${rx.fileId}/download`);
                    if (!isDemo) window.open(r.url, '_blank', 'noopener');
                  }}
                >
                  <Download /> PDF
                </Button>
              )}
            </div>
            <ul className="mt-4 space-y-2 text-sm">
              {rx.items.map((i) => (
                <li key={i.id} className="rounded-xl bg-porcelain-100 p-3">
                  <p className="font-semibold text-ink-900">
                    {i.drug} {i.strength}
                  </p>
                  <p className="text-ink-600">
                    {i.dosage} · {i.frequency} · {i.durationDays} days
                  </p>
                  {i.instructions && <p className="text-xs text-ink-500">{i.instructions}</p>}
                </li>
              ))}
            </ul>
            {rx.notes && <p className="mt-3 text-sm text-ink-500 italic">{rx.notes}</p>}
          </Card>
        ))}
      </div>
      <p className="mt-6 text-xs text-ink-400">Take medicines exactly as prescribed. Contact the clinic if you experience side effects.</p>
    </>
  );
}
