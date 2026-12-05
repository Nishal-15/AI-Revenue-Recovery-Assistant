'use client';

import { useQueryClient } from '@tanstack/react-query';
import { RotateCw } from 'lucide-react';
import { useState } from 'react';
import { PageTitle } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Select, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import { fmtDateTime, titleCase } from '@/lib/utils';

interface NotificationRow {
  id: string;
  channel: 'WHATSAPP' | 'SMS' | 'EMAIL' | 'IN_APP';
  template: string;
  status: 'QUEUED' | 'SENDING' | 'RETRY_SCHEDULED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'SKIPPED';
  provider?: string | null;
  error?: string | null;
  attempts: number;
  createdAt: string;
  sentAt?: string | null;
  deliveredAt?: string | null;
}

const TONE: Record<NotificationRow['status'], 'success' | 'gold' | 'neutral' | 'danger'> = {
  READ: 'success',
  DELIVERED: 'success',
  SENT: 'gold',
  QUEUED: 'neutral',
  SENDING: 'neutral',
  RETRY_SCHEDULED: 'gold',
  SKIPPED: 'neutral',
  FAILED: 'danger',
};

/**
 * Message log with real provider status. SKIPPED means no provider is configured
 * for that channel, so nothing was sent. Delivery and read states come from provider webhooks.
 */
export default function CommunicationsPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [channel, setChannel] = useState('');
  const qs = new URLSearchParams({ take: '200' });
  if (status) qs.set('status', status);
  if (channel) qs.set('channel', channel);
  const q = useApiQuery<NotificationRow[]>(['notifications', status, channel], `/notifications?${qs}`, { refetchInterval: 30_000 });
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const skipped = q.data?.filter((n) => n.status === 'SKIPPED').length ?? 0;

  async function retry(id: string) {
    setBusy(id);
    setError(undefined);
    try {
      await api.post(`/notifications/${id}/retry`, {});
      await qc.invalidateQueries({ queryKey: ['notifications'] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Retry failed');
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <>
      <PageTitle title="Communications" subtitle="Every WhatsApp, SMS and email the system attempted, with the provider’s real delivery status." />
      {skipped > 0 && (
        <p className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {skipped} message{skipped === 1 ? ' was' : 's were'} <strong>not sent</strong> because a provider isn’t configured for that channel. Add the credentials in the API’s <code>.env</code> (see docs/08-whatsapp.md).
        </p>
      )}
      <div className="mb-4 flex flex-wrap gap-3">
        <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)} className="h-9 w-44 text-sm">
          <option value="">All statuses</option>
          {Object.keys(TONE).map((s) => (
            <option key={s} value={s}>
              {titleCase(s)}
            </option>
          ))}
        </Select>
        <Select aria-label="Filter by channel" value={channel} onChange={(e) => setChannel(e.target.value)} className="h-9 w-40 text-sm">
          <option value="">All channels</option>
          <option value="WHATSAPP">WhatsApp</option>
          <option value="SMS">SMS</option>
          <option value="EMAIL">Email</option>
        </Select>
      </div>
      {error && <p className="mb-3 text-sm text-danger">{error}</p>}
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[48rem] text-sm">
          <thead className="bg-porcelain-50 text-left text-xs text-ink-400">
            <tr>
              <th className="px-5 py-3 font-medium">When</th>
              <th className="px-5 py-3 font-medium">Channel</th>
              <th className="px-5 py-3 font-medium">Message</th>
              <th className="px-5 py-3 font-medium">Status</th>
              <th className="px-5 py-3 font-medium">Detail</th>
              <th className="px-5 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-900/[0.05]">
            {q.isLoading && (
              <tr>
                <td colSpan={6} className="p-5">
                  <Skeleton className="h-40" />
                </td>
              </tr>
            )}
            {q.data?.map((n) => (
              <tr key={n.id}>
                <td className="px-5 py-3 whitespace-nowrap text-ink-500">{fmtDateTime(n.createdAt)}</td>
                <td className="px-5 py-3">{n.channel === 'WHATSAPP' ? 'WhatsApp' : titleCase(n.channel)}</td>
                <td className="px-5 py-3 text-ink-700">{titleCase(n.template.replace(/_/g, ' '))}</td>
                <td className="px-5 py-3">
                  <Badge tone={TONE[n.status]}>{titleCase(n.status)}</Badge>
                </td>
                <td className="max-w-xs px-5 py-3 text-xs text-ink-500">
                  {n.error ?? (n.deliveredAt ? `Delivered ${fmtDateTime(n.deliveredAt)}` : n.sentAt ? `Sent ${fmtDateTime(n.sentAt)}` : '')}
                  {n.attempts > 1 && <span className="block">Attempts: {n.attempts}</span>}
                </td>
                <td className="px-5 py-3 text-right">
                  {n.status === 'FAILED' && (
                    <Button size="sm" variant="outline" loading={busy === n.id} onClick={() => void retry(n.id)}>
                      <RotateCw /> Retry
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {q.data?.length === 0 && (
          <div className="p-6">
            <EmptyState title="No messages yet" description="Messages appear here when appointments are requested, confirmed, rescheduled or cancelled." />
          </div>
        )}
      </Card>
    </>
  );
}
