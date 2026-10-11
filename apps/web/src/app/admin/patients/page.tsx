'use client';

import { can, patientCreateSchema } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { PhoneLookup } from '@/components/admin/phone-lookup';
import { PageTitle } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Field, Input, Select, Skeleton } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/radix';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import { useAreaBase } from '@/lib/area';
import type { Paged, PatientSummary } from '@/lib/api/types';
import { fmtDate } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

function PatientsInner() {
  const base = useAreaBase();
  const params = useSearchParams();
  const router = useRouter();
  const role = useAuth((s) => s.user!.role);
  const [q, setQ] = useState(params.get('q') ?? '');
  const [term, setTerm] = useState(params.get('q') ?? '');
  const [creating, setCreating] = useState(false);
  const search = useApiQuery<PatientSummary[]>(['patients', 'search', term], term.length >= 2 ? `/patients/search?q=${encodeURIComponent(term)}` : null);
  const [filters, setFilters] = useState({ gender: '', city: '', registeredFrom: '', registeredTo: '', hasUpcoming: '' });
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ page: String(page), pageSize: '30' });
  for (const [k, v] of Object.entries(filters)) if (v.trim()) qs.set(k, v.trim());
  const list = useApiQuery<Paged<PatientSummary>>(['patients', 'list', qs.toString()], term.length >= 2 ? null : `/patients?${qs}`);
  const setFilter = (k: keyof typeof filters, v: string) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPage(1);
  };
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / 30)) : 1;
  const rows = term.length >= 2 ? search.data : list.data?.items;
  const loading = term.length >= 2 ? search.isLoading : list.isLoading;

  return (
    <>
      <PageTitle
        title="Patients"
        subtitle="Search by name (typo-tolerant), mobile number or Patient ID."
        actions={
          can(role, 'patient:create') && (
            <Button variant="ink" size="sm" onClick={() => setCreating(true)}>
              <UserPlus /> Register patient
            </Button>
          )
        }
      />
      {can(role, 'patient:lookup') && (
        <Card className="mb-6 p-5">
          <h2 className="mb-3 text-sm font-semibold text-ink-900">Phone lookup</h2>
          <PhoneLookup base={base} />
        </Card>
      )}
      <form
        role="search"
        className="mb-6 flex max-w-xl gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setTerm(q.trim());
          router.replace(`${base}/patients${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`);
        }}
      >
        <label htmlFor="patient-search" className="sr-only">
          Search patients
        </label>
        <Input id="patient-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Asha, 98200, AF-2026-000001" />
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>
      {term.length < 2 && (
        <div className="mb-4 flex flex-wrap items-end gap-3 text-sm" aria-label="Filters">
          <label className="grid gap-1 text-xs text-ink-500">
            Gender
            <Select value={filters.gender} onChange={(e) => setFilter('gender', e.target.value)} className="h-9 w-36 text-sm">
              <option value="">Any</option>
              <option value="FEMALE">Female</option>
              <option value="MALE">Male</option>
              <option value="OTHER">Other</option>
              <option value="UNDISCLOSED">Undisclosed</option>
            </Select>
          </label>
          <label className="grid gap-1 text-xs text-ink-500">
            City
            <Input value={filters.city} onChange={(e) => setFilter('city', e.target.value)} className="h-9 w-36 text-sm" />
          </label>
          <label className="grid gap-1 text-xs text-ink-500">
            Registered from
            <Input type="date" value={filters.registeredFrom} onChange={(e) => setFilter('registeredFrom', e.target.value)} className="h-9 text-sm" />
          </label>
          <label className="grid gap-1 text-xs text-ink-500">
            to
            <Input type="date" value={filters.registeredTo} onChange={(e) => setFilter('registeredTo', e.target.value)} className="h-9 text-sm" />
          </label>
          <label className="grid gap-1 text-xs text-ink-500">
            Upcoming visit
            <Select value={filters.hasUpcoming} onChange={(e) => setFilter('hasUpcoming', e.target.value)} className="h-9 w-32 text-sm">
              <option value="">Any</option>
              <option value="true">Booked</option>
              <option value="false">None</option>
            </Select>
          </label>
          {list.data && <p className="ml-auto text-xs text-ink-400">{list.data.total.toLocaleString('en-IN')} patients</p>}
        </div>
      )}
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="bg-porcelain-50 text-left text-xs text-ink-400">
            <tr>
              <th className="px-5 py-3 font-medium">Patient ID</th>
              <th className="px-5 py-3 font-medium">Name</th>
              <th className="px-5 py-3 font-medium">Mobile</th>
              <th className="px-5 py-3 font-medium">Email</th>
              <th className="px-5 py-3 font-medium">Registered</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-900/[0.05]">
            {loading && (
              <tr>
                <td colSpan={5} className="p-5">
                  <Skeleton className="h-40" />
                </td>
              </tr>
            )}
            {rows?.map((p) => (
              <tr key={p.id} className="hover:bg-porcelain-50">
                <td className="px-5 py-3 font-mono text-xs text-ink-500">{p.patientCode}</td>
                <td className="px-5 py-3">
                  <Link href={`${base}/patients/${p.id}`} className="font-medium text-ink-900 hover:underline">
                    {p.firstName} {p.lastName}
                  </Link>
                </td>
                <td className="px-5 py-3 text-ink-600">{p.phone}</td>
                <td className="px-5 py-3 text-ink-600">{p.email}</td>
                <td className="px-5 py-3 text-ink-500">{p.createdAt ? fmtDate(p.createdAt) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows?.length === 0 && (
          <div className="p-6">
            <EmptyState title="No matching patients" description="Check the spelling or search by mobile number." />
          </div>
        )}
      </Card>
      {term.length < 2 && pages > 1 && (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((x) => x - 1)}>
            Previous
          </Button>
          <span className="text-ink-500">
            Page {page} of {pages}
          </span>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage((x) => x + 1)}>
            Next
          </Button>
        </div>
      )}
      {creating && <RegisterDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function RegisterDialog({ onClose }: { onClose: () => void }) {
  const base = useAreaBase();
  const router = useRouter();
  const qc = useQueryClient();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Register a patient" description="A Patient ID (AF-YYYY-NNNNNN) is generated automatically.">
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = Object.fromEntries(new FormData(e.currentTarget));
            const parsed = patientCreateSchema.safeParse({ ...fd, phone: String(fd.phone).replace(/[\s-]/g, ''), email: fd.email || undefined, dateOfBirth: fd.dateOfBirth || undefined });
            if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
            setBusy(true);
            try {
              const p = await api.post<{ id: string }>('/patients', parsed.data);
              await qc.invalidateQueries({ queryKey: ['patients'] });
              router.push(`${base}/patients/${p.id}`);
            } catch (err) {
              setErrors({ form: err instanceof ApiError ? err.message : 'Could not register' });
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="First name" htmlFor="firstName" error={errors.firstName}>
            <Input id="firstName" name="firstName" />
          </Field>
          <Field label="Last name" htmlFor="lastName" error={errors.lastName}>
            <Input id="lastName" name="lastName" />
          </Field>
          <Field label="Mobile" htmlFor="phone" error={errors.phone}>
            <Input id="phone" name="phone" type="tel" placeholder="+91" />
          </Field>
          <Field label="Date of birth" htmlFor="dateOfBirth" error={errors.dateOfBirth}>
            <Input id="dateOfBirth" name="dateOfBirth" type="date" />
          </Field>
          <Field label="Email (optional)" htmlFor="email" error={errors.email} className="sm:col-span-2">
            <Input id="email" name="email" type="email" />
          </Field>
          {errors.form && <p className="text-sm text-danger sm:col-span-2">{errors.form}</p>}
          <Button type="submit" variant="ink" loading={busy} className="sm:col-span-2">
            Register patient
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function PatientsPage() {
  return (
    <Suspense>
      <PatientsInner />
    </Suspense>
  );
}
