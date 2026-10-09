'use client';

import { createStaffSchema } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldAlert, ShieldCheck, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { PageTitle } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, Field, Input, Select, Skeleton } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/radix';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import { fmtDateTime, titleCase } from '@/lib/utils';

interface Staff {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  status: string;
  mfaEnabled: boolean;
  lastLoginAt?: string | null;
  staffProfile?: { designation?: string | null } | null;
}

export default function StaffPage() {
  const q = useApiQuery<Staff[]>(['staff'], '/staff');
  const [inviting, setInviting] = useState(false);
  return (
    <>
      <PageTitle
        title="Staff & access"
        subtitle="Role-based access. Staff must enrol in two-factor authentication before they can open any record."
        actions={
          <Button variant="ink" size="sm" onClick={() => setInviting(true)}>
            <UserPlus /> Invite staff
          </Button>
        }
      />
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-sm">
          <thead className="bg-porcelain-50 text-left text-xs text-ink-400">
            <tr>
              <th className="px-5 py-3 font-medium">Name</th>
              <th className="px-5 py-3 font-medium">Role</th>
              <th className="px-5 py-3 font-medium">Two-factor</th>
              <th className="px-5 py-3 font-medium">Status</th>
              <th className="px-5 py-3 font-medium">Last sign-in</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-900/[0.05]">
            {q.isLoading && (
              <tr>
                <td colSpan={5} className="p-5">
                  <Skeleton className="h-40" />
                </td>
              </tr>
            )}
            {q.data?.map((s) => (
              <tr key={s.id}>
                <td className="px-5 py-3">
                  <p className="font-medium text-ink-900">
                    {s.firstName} {s.lastName}
                  </p>
                  <p className="text-xs text-ink-400">{s.email}</p>
                </td>
                <td className="px-5 py-3">
                  <Badge tone="gold">{titleCase(s.role)}</Badge>
                  {s.staffProfile?.designation && <p className="mt-1 text-xs text-ink-400">{s.staffProfile.designation}</p>}
                </td>
                <td className="px-5 py-3">
                  {s.mfaEnabled ? (
                    <span className="flex items-center gap-1 text-[#006300]">
                      <ShieldCheck className="size-4" /> Enabled
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-amber-800">
                      <ShieldAlert className="size-4" /> Pending enrolment
                    </span>
                  )}
                </td>
                <td className="px-5 py-3">
                  <Badge tone={s.status === 'ACTIVE' ? 'success' : 'neutral'}>{titleCase(s.status)}</Badge>
                </td>
                <td className="px-5 py-3 text-ink-500">{s.lastLoginAt ? fmtDateTime(s.lastLoginAt) : 'Never'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {inviting && <InviteDialog onClose={() => setInviting(false)} />}
    </>
  );
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Invite a team member" description="They’ll receive a secure link to set a password, then enrol in two-factor authentication.">
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const parsed = createStaffSchema.safeParse(Object.fromEntries(new FormData(e.currentTarget)));
            if (!parsed.success) return setError(parsed.error.issues[0]?.message);
            setBusy(true);
            try {
              await api.post('/staff', parsed.data);
              await qc.invalidateQueries({ queryKey: ['staff'] });
              onClose();
            } catch (err) {
              setError(err instanceof ApiError ? err.message : 'Could not invite');
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="First name" htmlFor="firstName">
            <Input id="firstName" name="firstName" />
          </Field>
          <Field label="Last name" htmlFor="lastName">
            <Input id="lastName" name="lastName" />
          </Field>
          <Field label="Work email" htmlFor="email" className="sm:col-span-2">
            <Input id="email" name="email" type="email" />
          </Field>
          <Field label="Role" htmlFor="role" className="sm:col-span-2">
            <Select id="role" name="role" defaultValue="RECEPTIONIST">
              {['DOCTOR', 'RECEPTIONIST', 'NURSE', 'FINANCE', 'SUPER_ADMIN'].map((r) => (
                <option key={r} value={r}>
                  {titleCase(r)}
                </option>
              ))}
            </Select>
          </Field>
          {error && <p className="text-sm text-danger sm:col-span-2">{error}</p>}
          <Button type="submit" variant="ink" loading={busy} className="sm:col-span-2">
            Send invitation
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
