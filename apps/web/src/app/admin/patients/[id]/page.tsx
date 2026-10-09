'use client';

import { can, clinicalNoteSchema, prescriptionSchema } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { AlertOctagon, CalendarPlus, Download, FileText, Image as ImageIcon, Lock, Pill, Plus, Upload } from 'lucide-react';
import Link from 'next/link';
import { use, useState } from 'react';
import { RiskPill } from '@/components/admin/appointment-actions';
import { PatientEditDialog } from '@/components/admin/patient-edit-dialog';
import { Odontogram } from '@/components/admin/odontogram';
import { PageTitle, statusTone } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, Field, Input, Select, Skeleton, Textarea } from '@/components/ui/primitives';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/radix';
import { api, ApiError, download } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { AppointmentDTO, FileDTO, InvoiceDTO, Paged, PrescriptionDTO, TreatmentPlanDTO } from '@/lib/api/types';
import { isDemo } from '@/lib/site-config';
import { uploadClinicalFile } from '@/lib/upload';
import { fmtDate, fmtDateTime, inr, titleCase } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

interface PatientDetail {
  id: string;
  patientCode: string;
  firstName: string;
  lastName: string;
  phone: string;
  email?: string | null;
  dateOfBirth?: string | null;
  gender: string;
  bloodGroup?: string | null;
  city?: string | null;
  addressLine?: string | null;
  postalCode?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  allergies: { id: string; substance: string; severity: string; reaction?: string | null }[];
  medications: { id: string; name: string; dosage?: string | null; active: boolean }[];
  medicalHistory?: { conditions: string[]; smoker?: boolean | null; bloodThinners?: boolean | null } | null;
  dentalHistory?: { chiefComplaint?: string | null } | null;
  upcomingAppointment?: AppointmentDTO | null;
  outstandingPaise: number;
}

interface Timeline {
  appointments: AppointmentDTO[];
  notes: { id: string; subjective?: string; objective?: string; assessment?: string; plan?: string; signedAt?: string | null; createdAt: string; author?: { firstName: string; lastName: string } }[];
  diagnoses: { id: string; code?: string | null; description: string; teeth: number[]; createdAt: string }[];
  plans: TreatmentPlanDTO[];
  prescriptions: PrescriptionDTO[];
  files: FileDTO[];
}

const age = (dob?: string | null) => (dob ? Math.floor((Date.now() - new Date(dob).getTime()) / 31_557_600_000) : null);

export default function PatientRecordPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const role = useAuth((s) => s.user!.role);
  const p = useApiQuery<PatientDetail>(['patient', id], `/patients/${id}`);
  const t = useApiQuery<Timeline>(['timeline', id], can(role, 'record:read') ? `/patients/${id}/timeline` : null);
  const chart = useApiQuery<{ teeth: { tooth: number; condition: string; surfaces: string[]; notes?: string }[] }>(['chart', id], can(role, 'record:read') ? `/patients/${id}/chart` : null);
  const [editing, setEditing] = useState(false);
  const invoices = useApiQuery<Paged<InvoiceDTO>>(['invoices', id], can(role, 'billing:read') ? `/billing/invoices?patientId=${id}` : null);

  if (p.isLoading) return <Skeleton className="h-96" />;
  if (p.isError || !p.data) return <EmptyState title="Patient not found" />;
  const pt = p.data;
  const severe = pt.allergies.filter((a) => ['SEVERE', 'ANAPHYLAXIS'].includes(a.severity));

  return (
    <>
      <PageTitle
        title={`${pt.firstName} ${pt.lastName}`}
        subtitle={`${pt.patientCode} · ${age(pt.dateOfBirth) ?? '—'} y · ${titleCase(pt.gender)} · ${pt.phone}${pt.bloodGroup ? ` · ${pt.bloodGroup}` : ''}`}
        actions={
          <div className="flex gap-2">
            {can(role, 'appointment:create') && (
              <Button asChild size="sm" variant="ink">
                <Link href={`/admin/appointments/new?patientId=${pt.id}`}>
                  <CalendarPlus /> Book
                </Link>
              </Button>
            )}
            {can(role, 'patient:update') && (
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                Edit details
              </Button>
            )}
          </div>
        }
      />
      {editing && <PatientEditDialog patient={pt} onClose={() => setEditing(false)} />}

      {severe.length > 0 && (
        <div role="alert" className="mb-6 flex items-start gap-3 rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">
          <AlertOctagon className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div>
            <p className="font-semibold">Allergy alert</p>
            <p>{severe.map((a) => `${a.substance} — ${titleCase(a.severity)}${a.reaction ? ` (${a.reaction})` : ''}`).join(' · ')}</p>
          </div>
        </div>
      )}

      <div className="mb-6 grid gap-4 md:grid-cols-3">
        <Card className="p-5">
          <p className="text-xs text-ink-500">Next appointment</p>
          {pt.upcomingAppointment ? (
            <>
              <p className="mt-1 font-semibold text-ink-900">{fmtDateTime(pt.upcomingAppointment.startsAt)}</p>
              <p className="text-sm text-ink-500">{pt.upcomingAppointment.service.name}</p>
              <div className="mt-2">
                <RiskPill risk={pt.upcomingAppointment.noShowRisk} drivers={pt.upcomingAppointment.noShowDrivers} />
              </div>
            </>
          ) : (
            <p className="mt-1 text-sm text-ink-400">None scheduled</p>
          )}
        </Card>
        <Card className="p-5">
          <p className="text-xs text-ink-500">Medical summary</p>
          <p className="mt-1 text-sm text-ink-800">{pt.medicalHistory?.conditions.length ? pt.medicalHistory.conditions.join(', ') : 'No conditions recorded'}</p>
          <p className="mt-1 text-xs text-ink-500">Medications: {pt.medications.filter((m) => m.active).map((m) => `${m.name}${m.dosage ? ` ${m.dosage}` : ''}`).join(', ') || 'none'}</p>
        </Card>
        <Card className="p-5">
          <p className="text-xs text-ink-500">Outstanding balance</p>
          <p className="mt-1 text-2xl font-semibold text-ink-900">{inr(pt.outstandingPaise)}</p>
          {pt.dentalHistory?.chiefComplaint && <p className="mt-1 text-xs text-ink-500">Chief complaint: {pt.dentalHistory.chiefComplaint}</p>}
        </Card>
      </div>

      {!can(role, 'record:read') ? (
        <Card className="p-8">
          <EmptyState icon={<Lock className="size-6" />} title="Clinical record restricted" description="Your role can manage demographics, appointments and billing, but not clinical notes or imaging." />
        </Card>
      ) : (
        <Tabs defaultValue="timeline">
          <TabsList className="mb-6">
            <TabsTrigger value="timeline">Visits</TabsTrigger>
            <TabsTrigger value="notes">Clinical notes</TabsTrigger>
            <TabsTrigger value="chart">Dental chart</TabsTrigger>
            <TabsTrigger value="plans">Treatment plans</TabsTrigger>
            <TabsTrigger value="rx">Prescriptions</TabsTrigger>
            <TabsTrigger value="files">X-rays & files</TabsTrigger>
            {can(role, 'billing:read') && <TabsTrigger value="billing">Billing</TabsTrigger>}
          </TabsList>

          <TabsContent value="timeline">
            <Card className="divide-y divide-ink-900/[0.05]">
              {t.data?.appointments.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center gap-4 p-4 text-sm">
                  <span className="w-44 font-medium text-ink-900">{fmtDateTime(a.startsAt)}</span>
                  <span className="flex-1 text-ink-600">
                    {a.service.name} · {a.doctor.title} {a.doctor.displayName}
                  </span>
                  <Badge tone={statusTone(a.status)}>{titleCase(a.status)}</Badge>
                </div>
              ))}
              {t.data?.appointments.length === 0 && <EmptyState title="No visits yet" />}
            </Card>
          </TabsContent>

          <TabsContent value="notes" className="space-y-4">
            {can(role, 'clinical-note:write') && <NoteForm patientId={id} />}
            {t.data?.diagnoses.length ? (
              <Card className="p-5">
                <p className="mb-3 text-sm font-semibold text-ink-900">Diagnoses</p>
                <ul className="space-y-1.5 text-sm">
                  {t.data.diagnoses.map((d) => (
                    <li key={d.id} className="flex flex-wrap gap-2">
                      {d.code && <Badge tone="info">{d.code}</Badge>}
                      <span className="text-ink-800">{d.description}</span>
                      {d.teeth.length > 0 && <span className="text-ink-400">teeth {d.teeth.join(', ')}</span>}
                      <span className="ml-auto text-xs text-ink-400">{fmtDate(d.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}
            {t.data?.notes.map((n) => (
              <Card key={n.id} className="p-5">
                <div className="mb-3 flex items-center justify-between text-xs text-ink-500">
                  <span>
                    {n.author?.firstName} {n.author?.lastName} · {fmtDateTime(n.createdAt)}
                  </span>
                  {n.signedAt ? <Badge tone="success">Signed</Badge> : <Badge tone="warning">Draft</Badge>}
                </div>
                <dl className="grid gap-3 text-sm sm:grid-cols-2">
                  {(['subjective', 'objective', 'assessment', 'plan'] as const).map((k) =>
                    n[k] ? (
                      <div key={k}>
                        <dt className="text-xs font-semibold tracking-wider text-champagne-700 uppercase">{k[0]!.toUpperCase()} — {k}</dt>
                        <dd className="mt-1 text-ink-700">{n[k]}</dd>
                      </div>
                    ) : null,
                  )}
                </dl>
              </Card>
            ))}
          </TabsContent>

          <TabsContent value="chart">
            <Card className="p-6">{chart.data ? <Odontogram teeth={chart.data.teeth} /> : <Skeleton className="h-40" />}</Card>
          </TabsContent>

          <TabsContent value="plans" className="space-y-4">
            {t.data?.plans.length === 0 && <EmptyState title="No treatment plans" />}
            {t.data?.plans.map((plan) => (
              <Card key={plan.id}>
                <CardHeader className="flex-row items-start justify-between">
                  <div>
                    <CardTitle>{plan.title}</CardTitle>
                    <p className="text-xs text-ink-500">
                      {plan.doctor.title} {plan.doctor.displayName} · {fmtDate(plan.createdAt)}
                    </p>
                  </div>
                  <div className="text-right">
                    <Badge tone={statusTone(plan.status)}>{titleCase(plan.status)}</Badge>
                    <p className="mt-1 text-lg font-semibold text-ink-900">{inr(plan.estimateTotalPaise)}</p>
                  </div>
                </CardHeader>
                <CardContent>
                  <table className="w-full text-sm">
                    <tbody className="divide-y divide-ink-900/[0.05]">
                      {plan.items.map((i) => (
                        <tr key={i.id}>
                          <td className="py-2 text-ink-400">Phase {i.phase}</td>
                          <td className="py-2 text-ink-800">
                            {i.service.name}
                            {i.teeth.length > 0 && <span className="text-ink-400"> · {i.teeth.join(', ')}</span>}
                          </td>
                          <td className="py-2 text-right">{inr(i.unitPricePaise * i.quantity - i.discountPaise)}</td>
                          <td className="py-2 text-right">
                            <Badge tone={i.status === 'DONE' ? 'success' : 'neutral'}>{titleCase(i.status)}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            ))}
          </TabsContent>

          <TabsContent value="rx" className="space-y-4">
            {can(role, 'prescription:write') && <PrescriptionForm patientId={id} allergies={pt.allergies.map((a) => a.substance)} />}
            {t.data?.prescriptions.map((rx) => (
              <Card key={rx.id} className="p-5">
                <p className="mb-3 flex items-center gap-2 text-xs text-ink-500">
                  <Pill className="size-4 text-champagne-600" /> {rx.doctor.title} {rx.doctor.displayName} · {fmtDate(rx.issuedAt)}
                </p>
                <ul className="space-y-1 text-sm">
                  {rx.items.map((i) => (
                    <li key={i.id}>
                      <strong className="text-ink-900">
                        {i.drug} {i.strength}
                      </strong>{' '}
                      — {i.dosage}, {i.frequency}, {i.durationDays} days{i.instructions ? ` · ${i.instructions}` : ''}
                    </li>
                  ))}
                </ul>
                {rx.notes && <p className="mt-2 text-xs text-ink-500 italic">{rx.notes}</p>}
              </Card>
            ))}
          </TabsContent>

          <TabsContent value="files" className="space-y-4">
            {can(role, 'file:upload') && <UploadCard patientId={id} />}
            <Card className="divide-y divide-ink-900/[0.05]">
              {t.data?.files.map((f) => (
                <div key={f.id} className="flex items-center gap-4 p-4 text-sm">
                  {f.mimeType.startsWith('image/') ? <ImageIcon className="size-5 text-champagne-600" /> : <FileText className="size-5 text-champagne-600" />}
                  <div className="flex-1">
                    <p className="font-medium text-ink-900">{f.description ?? f.fileName}</p>
                    <p className="text-xs text-ink-400">
                      {titleCase(f.kind)} · {(f.sizeBytes / 1_000_000).toFixed(1)} MB · {fmtDate(f.createdAt)}
                      {f.teeth.length ? ` · teeth ${f.teeth.join(', ')}` : ''}
                    </p>
                  </div>
                  <Badge tone={f.scanStatus === 'CLEAN' ? 'success' : f.scanStatus === 'PENDING' ? 'warning' : 'danger'}>{f.scanStatus === 'CLEAN' ? 'Scanned clean' : titleCase(f.scanStatus)}</Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={f.scanStatus !== 'CLEAN'}
                    onClick={async () => {
                      const r = await api.get<{ url: string }>(`/files/${f.id}/download`);
                      if (!isDemo) window.open(r.url, '_blank', 'noopener');
                    }}
                  >
                    <Download /> Open
                  </Button>
                </div>
              ))}
              {t.data?.files.length === 0 && <EmptyState title="No files yet" />}
            </Card>
          </TabsContent>

          {can(role, 'billing:read') && (
            <TabsContent value="billing">
              <Card className="divide-y divide-ink-900/[0.05]">
                {invoices.data?.items.map((inv) => (
                  <div key={inv.id} className="flex flex-wrap items-center gap-4 p-4 text-sm">
                    <span className="w-36 font-mono text-xs">{inv.number ?? 'Draft'}</span>
                    <span className="flex-1 text-ink-500">{inv.issuedAt ? fmtDate(inv.issuedAt) : '—'}</span>
                    <span className="font-medium">{inr(inv.totalPaise)}</span>
                    <Badge tone={statusTone(inv.status)}>{titleCase(inv.status)}</Badge>
                    {inv.number && (
                      <Button size="sm" variant="ghost" onClick={() => download(`/billing/invoices/${inv.id}/pdf`, `${inv.number!.replace(/\//g, '-')}.pdf`)}>
                        <Download /> PDF
                      </Button>
                    )}
                  </div>
                ))}
                {invoices.data?.items.length === 0 && <EmptyState title="No invoices" />}
              </Card>
            </TabsContent>
          )}
        </Tabs>
      )}
    </>
  );
}

function NoteForm({ patientId }: { patientId: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!open)
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Plus /> New SOAP note
      </Button>
    );
  return (
    <Card className="p-5">
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = Object.fromEntries(new FormData(e.currentTarget));
          const parsed = clinicalNoteSchema.safeParse({ ...fd, sign: fd.sign === 'on' });
          if (!parsed.success) return setError(parsed.error.issues[0]?.message);
          setBusy(true);
          try {
            await api.post(`/patients/${patientId}/notes`, parsed.data);
            await qc.invalidateQueries({ queryKey: ['timeline', patientId] });
            setOpen(false);
          } catch (err) {
            setError(err instanceof ApiError ? err.message : 'Could not save');
          } finally {
            setBusy(false);
          }
        }}
      >
        {(['subjective', 'objective', 'assessment', 'plan'] as const).map((k) => (
          <Field key={k} label={titleCase(k)} htmlFor={k}>
            <Textarea id={k} name={k} className="min-h-24" />
          </Field>
        ))}
        <label className="flex items-center gap-2 text-sm text-ink-600 sm:col-span-2">
          <input type="checkbox" name="sign" className="accent-champagne-600" /> Sign now — signed notes become immutable (corrections via addendum)
        </label>
        {error && <p className="text-sm text-danger sm:col-span-2">{error}</p>}
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" variant="ink" size="sm" loading={busy}>
            Save note
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function PrescriptionForm({ patientId, allergies }: { patientId: string; allergies: string[] }) {
  const qc = useQueryClient();
  const [rows, setRows] = useState(1);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!open)
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Plus /> New prescription
      </Button>
    );
  return (
    <Card className="p-5">
      {allergies.length > 0 && <p className="mb-4 rounded-xl bg-red-50 px-4 py-2 text-sm text-red-900">Recorded allergies: {allergies.join(', ')}</p>}
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const items = Array.from({ length: rows }, (_, i) => ({
            drug: String(fd.get(`drug${i}`) ?? ''),
            strength: String(fd.get(`strength${i}`) ?? '') || undefined,
            dosage: String(fd.get(`dosage${i}`) ?? ''),
            frequency: String(fd.get(`frequency${i}`) ?? ''),
            durationDays: Number(fd.get(`days${i}`) ?? 0),
          }));
          const parsed = prescriptionSchema.safeParse({ items, notes: fd.get('notes') || undefined });
          if (!parsed.success) return setError('Please complete every medicine row');
          const conflict = items.find((i) => allergies.some((a) => i.drug.toLowerCase().includes(a.toLowerCase().split(' ')[0]!)));
          if (conflict && !confirm(`${conflict.drug} may conflict with a recorded allergy. Prescribe anyway?`)) return;
          setBusy(true);
          try {
            await api.post(`/patients/${patientId}/prescriptions`, parsed.data);
            await qc.invalidateQueries({ queryKey: ['timeline', patientId] });
            setOpen(false);
          } catch (err) {
            setError(err instanceof ApiError ? err.message : 'Could not save');
          } finally {
            setBusy(false);
          }
        }}
      >
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_1.5fr_0.8fr]">
            <Input name={`drug${i}`} placeholder="Medicine" aria-label="Medicine" />
            <Input name={`strength${i}`} placeholder="Strength" aria-label="Strength" />
            <Input name={`dosage${i}`} placeholder="Dose" aria-label="Dose" />
            <Input name={`frequency${i}`} placeholder="Frequency" aria-label="Frequency" />
            <Input name={`days${i}`} type="number" min={1} placeholder="Days" aria-label="Days" />
          </div>
        ))}
        <Button type="button" variant="ghost" size="sm" onClick={() => setRows((r) => r + 1)}>
          <Plus /> Add medicine
        </Button>
        <Textarea name="notes" placeholder="Advice / notes" />
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex gap-2">
          <Button type="submit" variant="ink" size="sm" loading={busy}>
            Issue prescription
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
        <p className="text-xs text-ink-400">A signed PDF is generated, stored encrypted, and the patient is notified to view it in their portal.</p>
      </form>
    </Card>
  );
}

function UploadCard({ patientId }: { patientId: string }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  return (
    <Card className="p-5">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const file = fd.get('file') as File | null;
          if (!file?.size) return setMsg('Choose a file first');
          if (isDemo) return setMsg('Demo mode: uploads go to encrypted S3 + malware scanning in production.');
          setBusy(true);
          setMsg(undefined);
          try {
            await uploadClinicalFile({ file, patientId, kind: fd.get('kind') as 'XRAY', description: String(fd.get('description') ?? '') || undefined });
            setMsg('Uploaded and scanned clean.');
            await qc.invalidateQueries({ queryKey: ['timeline', patientId] });
          } catch (err) {
            setMsg(err instanceof ApiError ? err.message : 'Upload failed');
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="File" htmlFor="file" className="min-w-56 flex-1">
          <Input id="file" name="file" type="file" accept=".jpg,.jpeg,.png,.webp,.pdf,.dcm" className="pt-2.5" />
        </Field>
        <Field label="Type" htmlFor="kind">
          <Select id="kind" name="kind" defaultValue="XRAY">
            <option value="XRAY">X-ray / CBCT</option>
            <option value="INTRAORAL_PHOTO">Intraoral photo</option>
            <option value="REPORT">Report</option>
            <option value="OTHER">Other</option>
          </Select>
        </Field>
        <Field label="Description" htmlFor="description" className="min-w-48 flex-1">
          <Input id="description" name="description" placeholder="e.g. OPG pre-op" />
        </Field>
        <Button type="submit" variant="ink" loading={busy}>
          <Upload /> Upload
        </Button>
      </form>
      {msg && <p className="mt-3 text-sm text-ink-600">{msg}</p>}
      <p className="mt-2 text-xs text-ink-400">JPEG, PNG, WebP, PDF or DICOM up to 50 MB. Files are checksum-verified and malware-scanned before anyone can open them.</p>
    </Card>
  );
}
