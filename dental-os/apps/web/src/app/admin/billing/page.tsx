'use client';

import { can, invoiceCreateSchema } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Download, FilePlus2, IndianRupee, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { BarList, SERIES, StatTile } from '@/components/admin/charts';
import { PatientPicker } from '@/components/admin/patient-picker';
import { PageTitle, statusTone } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input, Select, Skeleton } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/radix';
import { api, ApiError, download } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { InvoiceDTO, Paged, PatientSummary, ServiceDTO } from '@/lib/api/types';
import { compactINR, fmtDate, inr, titleCase } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

interface Outstanding {
  totalPaise: number;
  buckets: { current: number; d30: number; d60: number; d90: number };
  items: { id: string; number: string | null; patient: { firstName: string; lastName: string; patientCode: string; phone: string }; balancePaise: number; ageDays: number }[];
}
interface Report {
  collectedPaise: number;
  refundedPaise: number;
  netPaise: number;
  paymentsCount: number;
  invoiced: { count: number; totalPaise: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number };
  byMethod: { method: string; amountPaise: number }[];
}

export default function BillingPage() {
  const role = useAuth((s) => s.user!.role);
  const [status, setStatus] = useState('');
  const [paying, setPaying] = useState<InvoiceDTO | null>(null);
  const [creating, setCreating] = useState(false);
  const today = new Date();
  const fyStart = `${today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1}-04-01`;
  const invoices = useApiQuery<Paged<InvoiceDTO>>(['invoices', status], `/billing/invoices?pageSize=50${status ? `&status=${status}` : ''}`);
  const outstanding = useApiQuery<Outstanding>(['outstanding'], '/billing/outstanding');
  const report = useApiQuery<Report>(['report', fyStart], can(role, 'finance:report') ? `/billing/reports/financial?from=${fyStart}&to=${today.toISOString().slice(0, 10)}` : null);
  const o = outstanding.data;
  const r = report.data;

  return (
    <>
      <PageTitle
        title="Billing"
        subtitle="GST invoices, payments, EMI plans and outstanding dues · financial year to date"
        actions={
          can(role, 'invoice:create') && (
            <Button variant="ink" size="sm" onClick={() => setCreating(true)}>
              <FilePlus2 /> New invoice
            </Button>
          )
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {r ? (
          <>
            <StatTile hero label="Net collections (FY)" value={compactINR(r.netPaise)} />
            <StatTile label="Invoiced (FY)" value={compactINR(r.invoiced.totalPaise)} />
            <StatTile label="GST collected" value={compactINR(r.invoiced.cgstPaise + r.invoiced.sgstPaise + r.invoiced.igstPaise)} />
          </>
        ) : (
          can(role, 'finance:report') && Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-32 rounded-2xl" />)
        )}
        <StatTile label="Outstanding dues" value={o ? compactINR(o.totalPaise) : '…'} />
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Receivables ageing</CardTitle>
            <CardDescription>Balance by days past due</CardDescription>
          </CardHeader>
          <CardContent>
            {o && (
              <BarList
                caption="Receivables ageing"
                format={(v) => inr(v)}
                color={SERIES[0]}
                items={[
                  { label: 'Not yet due', value: o.buckets.current },
                  { label: '1–30 days', value: o.buckets.d30 },
                  { label: '31–60 days', value: o.buckets.d60 },
                  { label: '60+ days', value: o.buckets.d90 },
                ]}
              />
            )}
          </CardContent>
        </Card>
        {r && (
          <Card>
            <CardHeader>
              <CardTitle>Collections by method</CardTitle>
              <CardDescription>{r.paymentsCount} payments this financial year</CardDescription>
            </CardHeader>
            <CardContent>
              <BarList caption="Collections by method" format={(v) => compactINR(v)} color={SERIES[1]} items={r.byMethod.sort((a, b) => b.amountPaise - a.amountPaise).map((m) => ({ label: titleCase(m.method), value: m.amountPaise }))} />
            </CardContent>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <CardTitle>Invoices</CardTitle>
          <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)} className="h-9 w-48 text-sm">
            <option value="">All statuses</option>
            {['ISSUED', 'PARTIALLY_PAID', 'PAID', 'DRAFT', 'VOID', 'REFUNDED'].map((s) => (
              <option key={s} value={s}>
                {titleCase(s)}
              </option>
            ))}
          </Select>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="text-left text-xs text-ink-400">
              <tr>
                <th className="pb-2 font-medium">Invoice</th>
                <th className="pb-2 font-medium">Patient</th>
                <th className="pb-2 font-medium">Issued</th>
                <th className="pb-2 text-right font-medium">Total</th>
                <th className="pb-2 text-right font-medium">Balance</th>
                <th className="pb-2 font-medium">Status</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-900/[0.05]" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {invoices.data?.items.map((inv) => {
                const bal = inv.totalPaise - inv.amountPaidPaise;
                return (
                  <tr key={inv.id}>
                    <td className="py-2.5 font-mono text-xs">{inv.number ?? 'Draft'}</td>
                    <td className="py-2.5">
                      {inv.patient?.firstName} {inv.patient?.lastName} <span className="text-xs text-ink-400">{inv.patient?.patientCode}</span>
                    </td>
                    <td className="py-2.5 text-ink-500">{inv.issuedAt ? fmtDate(inv.issuedAt) : '—'}</td>
                    <td className="py-2.5 text-right">{inr(inv.totalPaise)}</td>
                    <td className="py-2.5 text-right font-medium">{inr(bal)}</td>
                    <td className="py-2.5">
                      <Badge tone={statusTone(inv.status)}>{titleCase(inv.status)}</Badge>
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      {bal > 0 && can(role, 'payment:record') && ['ISSUED', 'PARTIALLY_PAID'].includes(inv.status) && (
                        <Button size="sm" variant="ink" onClick={() => setPaying(inv)}>
                          <IndianRupee /> Record payment
                        </Button>
                      )}
                      {inv.number && (
                        <Button size="sm" variant="ghost" onClick={() => download(`/billing/invoices/${inv.id}/pdf`, `${inv.number!.replace(/\//g, '-')}.pdf`)} aria-label={`Download ${inv.number}`}>
                          <Download />
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {paying && <PaymentDialog invoice={paying} onClose={() => setPaying(null)} />}
      {creating && <InvoiceDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function PaymentDialog({ invoice, onClose }: { invoice: InvoiceDTO; onClose: () => void }) {
  const qc = useQueryClient();
  const balance = invoice.totalPaise - invoice.amountPaidPaise;
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Record a payment" description={`${invoice.number} · balance ${inr(balance)}`}>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const amountPaise = Math.round(Number(fd.get('amount')) * 100);
            if (!amountPaise || amountPaise > balance) return setError(`Enter an amount up to ${inr(balance)}`);
            setBusy(true);
            try {
              await api.post('/billing/payments', { invoiceId: invoice.id, amountPaise, method: fd.get('method'), reference: fd.get('reference') || undefined });
              await Promise.all([qc.invalidateQueries({ queryKey: ['invoices'] }), qc.invalidateQueries({ queryKey: ['outstanding'] }), qc.invalidateQueries({ queryKey: ['report'] })]);
              onClose();
            } catch (err) {
              setError(err instanceof ApiError ? err.message : 'Could not record payment');
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Amount (₹)" htmlFor="amount">
            <Input id="amount" name="amount" type="number" step="0.01" min="1" defaultValue={(balance / 100).toFixed(2)} />
          </Field>
          <Field label="Method" htmlFor="method">
            <Select id="method" name="method" defaultValue="UPI">
              {['UPI', 'CARD', 'CASH', 'NETBANKING', 'CHEQUE', 'BANK_TRANSFER'].map((m) => (
                <option key={m} value={m}>
                  {titleCase(m)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Reference (UPI ref / cheque no.)" htmlFor="reference">
            <Input id="reference" name="reference" />
          </Field>
          {error && <p className="text-sm text-danger">{error}</p>}
          <Button type="submit" variant="ink" className="w-full" loading={busy}>
            Record payment & send receipt
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface Line {
  key: number;
  serviceId?: string;
  description: string;
  quantity: number;
  unitRupees: string;
  discountRupees: string;
  gstRate: number;
  sacCode?: string;
}

const toPaise = (r: string) => Math.round((Number(r) || 0) * 100);
const blankLine = (): Line => ({ key: Date.now() + Math.random(), description: '', quantity: 1, unitRupees: '', discountRupees: '', gstRate: 0 });

/** Create a GST invoice. Totals and tax are computed server-side; the figure shown here is an estimate. */
function InvoiceDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const services = useApiQuery<ServiceDTO[]>(['services'], '/services');
  const [patient, setPatient] = useState<PatientSummary>();
  const [lines, setLines] = useState<Line[]>(() => [blankLine()]);
  const [issue, setIssue] = useState(true);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const set = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pickService = (key: number, id: string) => {
    const svc = services.data?.find((x) => x.id === id);
    set(key, svc ? { serviceId: svc.id, description: svc.name, unitRupees: String(svc.basePricePaise / 100), gstRate: Number(svc.gstRate ?? 0), sacCode: svc.sacCode } : { serviceId: undefined, sacCode: undefined });
  };
  const estimate = lines.reduce((sum, l) => {
    const net = Math.max(0, toPaise(l.unitRupees) * l.quantity - toPaise(l.discountRupees));
    return sum + net + Math.round((net * l.gstRate) / 100);
  }, 0);

  async function submit() {
    setError(undefined);
    if (!patient) return setError('Choose a patient');
    const parsed = invoiceCreateSchema.safeParse({
      patientId: patient.id,
      notes: notes.trim() || undefined,
      issue,
      items: lines.map((l) => ({
        serviceId: l.serviceId,
        description: l.description,
        sacCode: l.sacCode,
        quantity: l.quantity,
        unitPricePaise: toPaise(l.unitRupees),
        discountPaise: toPaise(l.discountRupees),
        gstRate: l.gstRate,
      })),
    });
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      return setError(`${i?.path.join(' › ')}: ${i?.message}`);
    }
    setBusy(true);
    try {
      await api.post('/billing/invoices', parsed.data);
      await Promise.all([qc.invalidateQueries({ queryKey: ['invoices'] }), qc.invalidateQueries({ queryKey: ['outstanding'] })]);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the invoice');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl" title="New invoice" description="Tax is calculated by the server (CGST + SGST, or IGST by place of supply). Issued invoices receive the next sequential invoice number.">
        <div className="space-y-5">
          <Field label="Patient" htmlFor="inv-patient">
            <PatientPicker id="inv-patient" value={patient} onChange={setPatient} />
          </Field>
          <div className="space-y-3">
            {lines.map((l, i) => (
              <div key={l.key} className="grid gap-2 rounded-xl border border-ink-900/[0.06] p-3 sm:grid-cols-12">
                <Select aria-label={`Line ${i + 1} service`} value={l.serviceId ?? ''} onChange={(e) => pickService(l.key, e.target.value)} className="h-9 text-sm sm:col-span-4">
                  <option value="">Custom item…</option>
                  {services.data?.map((svc) => (
                    <option key={svc.id} value={svc.id}>
                      {svc.name}
                    </option>
                  ))}
                </Select>
                <Input aria-label={`Line ${i + 1} description`} placeholder="Description" value={l.description} onChange={(e) => set(l.key, { description: e.target.value })} className="h-9 text-sm sm:col-span-8" />
                <label className="flex items-center gap-1 text-xs text-ink-500 sm:col-span-2">
                  Qty
                  <Input type="number" min={1} max={100} value={l.quantity} onChange={(e) => set(l.key, { quantity: Math.max(1, Number(e.target.value) || 1) })} className="h-9 text-sm" />
                </label>
                <label className="flex items-center gap-1 text-xs text-ink-500 sm:col-span-3">
                  ₹
                  <Input inputMode="decimal" placeholder="Unit price" value={l.unitRupees} onChange={(e) => set(l.key, { unitRupees: e.target.value })} className="h-9 text-sm" />
                </label>
                <label className="flex items-center gap-1 text-xs text-ink-500 sm:col-span-3">
                  Discount ₹
                  <Input inputMode="decimal" placeholder="0" value={l.discountRupees} onChange={(e) => set(l.key, { discountRupees: e.target.value })} className="h-9 text-sm" />
                </label>
                <label className="flex items-center gap-1 text-xs text-ink-500 sm:col-span-3">
                  GST
                  <Select value={l.gstRate} onChange={(e) => set(l.key, { gstRate: Number(e.target.value) })} className="h-9 text-sm">
                    {[0, 5, 12, 18, 28].map((g) => (
                      <option key={g} value={g}>
                        {g}%
                      </option>
                    ))}
                  </Select>
                </label>
                <div className="flex justify-end sm:col-span-1">
                  {lines.length > 1 && (
                    <Button type="button" size="icon" variant="ghost" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label={`Remove line ${i + 1}`}>
                      <Trash2 />
                    </Button>
                  )}
                </div>
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" onClick={() => setLines((ls) => [...ls, blankLine()])}>
              <Plus /> Add line
            </Button>
          </div>
          <Field label="Notes (optional)" htmlFor="inv-notes">
            <Input id="inv-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
          </Field>
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input type="checkbox" checked={issue} onChange={(e) => setIssue(e.target.checked)} className="size-4 accent-ink-900" />
            Issue now (assigns the invoice number; untick to save as a draft)
          </label>
          <div className="flex items-center justify-between border-t border-ink-900/[0.06] pt-4">
            <p className="text-sm text-ink-500">
              Estimated total <span className="text-lg font-semibold text-ink-900">{inr(estimate)}</span>
            </p>
            <Button type="button" variant="ink" loading={busy} onClick={() => void submit()}>
              {issue ? 'Create & issue' : 'Save draft'}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
