'use client';

import { ShieldCheck, ShieldX } from 'lucide-react';
import { useState } from 'react';
import { PageTitle } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import { fmtDateTime, titleCase } from '@/lib/utils';

interface Row {
  id: string;
  action: string;
  actorRole?: string;
  entityType?: string;
  entityId?: string;
  patientId?: string;
  ip?: string;
  createdAt: string;
  actor?: { firstName: string; lastName: string; email: string } | null;
}

export default function AuditPage() {
  const q = useApiQuery<{ items: Row[]; total: number }>(['audit'], '/audit?pageSize=100');
  const [verify, setVerify] = useState<{ ok: boolean; checked: number; brokenAtId?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <PageTitle
        title="Audit log"
        subtitle="Append-only and hash-chained: every record view, change, sign-in and export is recorded and tamper-evident."
        actions={
          <Button
            variant="outline"
            size="sm"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setVerify(await api.get('/audit/verify'));
              setBusy(false);
            }}
          >
            <ShieldCheck /> Verify chain integrity
          </Button>
        }
      />
      {verify && (
        <div role="status" className={`mb-6 flex items-center gap-3 rounded-2xl p-4 text-sm ${verify.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-red-50 text-red-900'}`}>
          {verify.ok ? <ShieldCheck className="size-5" /> : <ShieldX className="size-5" />}
          {verify.ok ? `Chain intact — ${verify.checked.toLocaleString('en-IN')} entries verified.` : `Tampering detected at entry #${verify.brokenAtId}. Escalate to the security officer.`}
        </div>
      )}
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[48rem] text-sm">
          <thead className="bg-porcelain-50 text-left text-xs text-ink-400">
            <tr>
              <th className="px-5 py-3 font-medium">When</th>
              <th className="px-5 py-3 font-medium">Actor</th>
              <th className="px-5 py-3 font-medium">Action</th>
              <th className="px-5 py-3 font-medium">Entity</th>
              <th className="px-5 py-3 font-medium">IP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-900/[0.05]">
            {q.isLoading && (
              <tr>
                <td colSpan={5} className="p-5">
                  <Skeleton className="h-60" />
                </td>
              </tr>
            )}
            {q.data?.items.map((r) => (
              <tr key={r.id}>
                <td className="px-5 py-2.5 whitespace-nowrap text-ink-500">{fmtDateTime(r.createdAt)}</td>
                <td className="px-5 py-2.5">
                  {r.actor ? `${r.actor.firstName} ${r.actor.lastName}`.trim() : 'System / anonymous'}
                  {r.actorRole && <span className="ml-2 text-xs text-ink-400">{titleCase(r.actorRole)}</span>}
                </td>
                <td className="px-5 py-2.5">
                  <Badge tone={r.action.includes('failed') || r.action.includes('reuse') ? 'danger' : r.action.includes('read') || r.action.includes('download') ? 'info' : 'neutral'}>{r.action}</Badge>
                </td>
                <td className="px-5 py-2.5 font-mono text-xs text-ink-500">{r.entityId ?? r.patientId ?? '—'}</td>
                <td className="px-5 py-2.5 font-mono text-xs text-ink-400">{r.ip ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
