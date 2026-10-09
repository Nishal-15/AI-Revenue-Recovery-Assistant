'use client';

import { useQueryClient } from '@tanstack/react-query';
import { CreditCard, Download } from 'lucide-react';
import { useState } from 'react';
import { statusTone } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { api, ApiError, download } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { InvoiceDTO, Paged } from '@/lib/api/types';
import { fmtDate, inr, titleCase } from '@/lib/utils';

interface RazorpayOrder {
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  prefill: Record<string, string | undefined>;
  demoPaid?: boolean;
}

declare global {
  interface Window {
    Razorpay?: new (opts: Record<string, unknown>) => { open: () => void };
  }
}

function loadRazorpay(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = Object.assign(document.createElement('script'), { src: 'https://checkout.razorpay.com/v1/checkout.js', async: true });
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load payment gateway'));
    document.body.appendChild(s);
  });
}

export default function MyInvoices() {
  const qc = useQueryClient();
  const q = useApiQuery<Paged<InvoiceDTO>>(['me', 'invoices'], '/billing/invoices');
  const [paying, setPaying] = useState<string>();
  const [msg, setMsg] = useState<string>();

  async function pay(inv: InvoiceDTO) {
    setPaying(inv.id);
    setMsg(undefined);
    try {
      const order = await api.post<RazorpayOrder>(`/billing/invoices/${inv.id}/online-order`);
      if (order.demoPaid) {
        setMsg('Demo mode: payment simulated. In production this opens Razorpay Checkout (UPI, cards, net banking).');
        await qc.invalidateQueries({ queryKey: ['me'] });
        return;
      }
      await loadRazorpay();
      new window.Razorpay!({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amount,
        currency: order.currency,
        name: order.name,
        description: order.description,
        prefill: order.prefill,
        theme: { color: '#0b111c' },
        handler: async (r: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
          await api.post('/billing/payments/verify', { orderId: r.razorpay_order_id, paymentId: r.razorpay_payment_id, signature: r.razorpay_signature });
          setMsg('Payment received — your receipt is on its way.');
          await qc.invalidateQueries({ queryKey: ['me'] });
        },
      }).open();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : 'Payment could not be started');
    } finally {
      setPaying(undefined);
    }
  }

  return (
    <>
      <h1 className="mb-8 text-4xl text-ink-900">Invoices & payments</h1>
      {msg && (
        <p role="status" className="mb-6 rounded-xl bg-mist-100 px-4 py-3 text-sm text-mist-700">
          {msg}
        </p>
      )}
      {q.isLoading && <Skeleton className="h-60" />}
      {q.data?.items.length === 0 && <EmptyState title="No invoices" />}
      <div className="space-y-4">
        {q.data?.items.map((inv) => {
          const balance = inv.totalPaise - inv.amountPaidPaise;
          return (
            <Card key={inv.id} className="p-6">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <div className="flex-1">
                  <p className="font-mono text-sm text-ink-900">{inv.number}</p>
                  <p className="text-sm text-ink-500">
                    {inv.items?.map((i) => i.description).join(', ')} · issued {inv.issuedAt ? fmtDate(inv.issuedAt) : '—'}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xl font-semibold text-ink-900">{inr(inv.totalPaise)}</p>
                  {balance > 0 && <p className="text-xs text-ink-500">Balance {inr(balance)}</p>}
                </div>
                <Badge tone={statusTone(inv.status)}>{titleCase(inv.status)}</Badge>
                <div className="flex gap-2">
                  {balance > 0 && (
                    <Button size="sm" variant="gold" loading={paying === inv.id} onClick={() => pay(inv)}>
                      <CreditCard /> Pay {inr(balance)}
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => download(`/billing/invoices/${inv.id}/pdf`, `${inv.number?.replace(/\//g, '-')}.pdf`)} aria-label="Download invoice PDF">
                    <Download />
                  </Button>
                </div>
              </div>
              {inv.emiPlan && (
                <div className="mt-5 rounded-xl bg-porcelain-100 p-4">
                  <p className="mb-3 text-xs font-semibold tracking-wider text-champagne-700 uppercase">EMI plan · {inv.emiPlan.months} months</p>
                  <ol className="grid gap-2 sm:grid-cols-4">
                    {inv.emiPlan.installments.map((i) => (
                      <li key={i.id} className="rounded-lg bg-white p-3 text-sm">
                        <p className="font-medium">{inr(i.amountPaise)}</p>
                        <p className="text-xs text-ink-500">Due {fmtDate(i.dueDate)}</p>
                        <Badge tone={i.status === 'PAID' ? 'success' : i.status === 'OVERDUE' ? 'danger' : 'neutral'} className="mt-1">
                          {titleCase(i.status)}
                        </Badge>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </>
  );
}
