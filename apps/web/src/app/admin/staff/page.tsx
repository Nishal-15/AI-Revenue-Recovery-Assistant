'use client';

import { ASSIGNABLE_STAFF_ROLES, can, canManageRole, createStaffSchema, ROLE_LABELS, type Role } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Copy, KeyRound, LockOpen, Pencil, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { PageTitle } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, Checkbox, Field, Input, Select, Skeleton } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/radix';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { ServiceDTO } from '@/lib/api/types';
import { fmtDateTime, titleCase } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

interface Staff {
  id: string;
  email: string;
  phone?: string | null;
  firstName: string;
  lastName: string;
  role: Role;
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED' | string;
  lastLoginAt?: string | null;
  /** set after 5 wrong passwords; cleared by Unlock or after 15 minutes */
  lockedUntil?: string | null;
  staffProfile?: { department?: string | null; designation?: string | null } | null;
  doctor?: { id: string; slug: string; specialization: string } | null;
}

export default function StaffPage() {
  const me = useAuth((s) => s.user);
  const q = useApiQuery<Staff[]>(['staff'], '/staff');
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<Staff>();
  const [hoursFor, setHoursFor] = useState<Staff>();
  const [resetting, setResetting] = useState<Staff>();
  const qc = useQueryClient();
  const [unlockError, setUnlockError] = useState<string>();
  const unlock = async (s: Staff) => {
    setUnlockError(undefined);
    try {
      await api.post(`/staff/${s.id}/unlock`);
      await qc.invalidateQueries({ queryKey: ['staff'] });
    } catch (err) {
      setUnlockError(err instanceof ApiError ? err.message : 'Could not unlock the account');
    }
  };
  const canHours = !!me && can(me.role, 'schedule:manage');
  return (
    <>
      <PageTitle
        title="Staff & access"
        subtitle="Role-based access. Staff sign in with their password plus a one-time code sent to their email."
        actions={
          <Button variant="ink" size="sm" onClick={() => setInviting(true)}>
            <UserPlus /> Invite staff
          </Button>
        }
      />
      {q.error && <p className="mb-4 text-sm text-danger">{q.error.message}</p>}
      {unlockError && <p className="mb-4 text-sm text-danger" role="alert">{unlockError}</p>}
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[52rem] text-sm">
          <thead className="bg-porcelain-50 text-left text-xs text-ink-400">
            <tr>
              <th className="px-5 py-3 font-medium">Name</th>
              <th className="px-5 py-3 font-medium">Role</th>
              <th className="px-5 py-3 font-medium">Status</th>
              <th className="px-5 py-3 font-medium">Last sign-in</th>
              <th className="px-5 py-3 font-medium sr-only">Actions</th>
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
            {q.data?.map((s) => {
              const manageable = !!me && me.id !== s.id && canManageRole(me.role, s.role);
              const locked = !!s.lockedUntil && new Date(s.lockedUntil) > new Date();
              return (
                <tr key={s.id}>
                  <td className="px-5 py-3">
                    <p className="font-medium text-ink-900">
                      {s.firstName} {s.lastName}
                    </p>
                    <p className="text-xs text-ink-400">{s.email}</p>
                  </td>
                  <td className="px-5 py-3">
                    <Badge tone="gold">{ROLE_LABELS[s.role] ?? titleCase(s.role)}</Badge>
                    {(s.doctor?.specialization ?? s.staffProfile?.designation) && <p className="mt-1 text-xs text-ink-400">{s.doctor?.specialization ?? s.staffProfile?.designation}</p>}
                  </td>
                  <td className="px-5 py-3">
                    <Badge tone={s.status === 'ACTIVE' ? 'success' : 'neutral'}>{titleCase(s.status)}</Badge>
                    {locked && (
                      <p className="mt-1">
                        <Badge tone="danger">Locked until {new Date(s.lockedUntil!).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</Badge>
                      </p>
                    )}
                  </td>
                  <td className="px-5 py-3 text-ink-500">{s.lastLoginAt ? fmtDateTime(s.lastLoginAt) : 'Never'}</td>
                  <td className="px-5 py-3">
                    <div className="flex justify-end gap-1">
                      {s.doctor && canHours && (
                        <Button size="sm" variant="ghost" onClick={() => setHoursFor(s)} aria-label={`Working hours for ${s.firstName}`}>
                          <CalendarClock /> Hours
                        </Button>
                      )}
                      {manageable && locked && (
                        <Button size="sm" variant="ghost" onClick={() => void unlock(s)} aria-label={`Unlock ${s.firstName}`}>
                          <LockOpen /> Unlock
                        </Button>
                      )}
                      {manageable && s.status === 'ACTIVE' && (
                        <Button size="sm" variant="ghost" onClick={() => setResetting(s)} aria-label={`Send ${s.firstName} a password reset link`}>
                          <KeyRound /> Reset password
                        </Button>
                      )}
                      {manageable && (
                        <Button size="sm" variant="ghost" onClick={() => setEditing(s)} aria-label={`Edit ${s.firstName}`}>
                          <Pencil /> Edit
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      {inviting && me && <InviteDialog actorRole={me.role} onClose={() => setInviting(false)} />}
      {editing && me && <EditDialog staff={editing} actorRole={me.role} onClose={() => setEditing(undefined)} />}
      {resetting && <ResetPasswordDialog staff={resetting} onClose={() => setResetting(undefined)} />}
      {hoursFor?.doctor && <HoursDialog staff={hoursFor} doctorId={hoursFor.doctor.id} onClose={() => setHoursFor(undefined)} />}
    </>
  );
}

/** Super Admin, Doctor, Receptionist — whichever of those this administrator may grant. */
const assignableRoles = (actor: Role) => (ASSIGNABLE_STAFF_ROLES as readonly Role[]).filter((r) => canManageRole(actor, r));

function InviteDialog({ actorRole, onClose }: { actorRole: Role; onClose: () => void }) {
  const qc = useQueryClient();
  const services = useApiQuery<ServiceDTO[]>(['services'], '/services');
  const [role, setRole] = useState<Role>('RECEPTIONIST');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [setupLink, setSetupLink] = useState<string>();

  if (setupLink) {
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent title="Invitation created" description="No email provider is configured (EMAIL_PROVIDER=console), so the set-password link is shown here once. Share it with the team member over a secure channel. It expires in 72 hours.">
          <div className="flex gap-2">
            <Input readOnly value={setupLink} onFocus={(e) => e.currentTarget.select()} aria-label="Set-password link" />
            <Button type="button" variant="outline" onClick={() => void navigator.clipboard.writeText(setupLink)} aria-label="Copy link">
              <Copy />
            </Button>
          </div>
          <Button className="mt-5 w-full" variant="ink" onClick={onClose}>
            Done
          </Button>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Invite a team member" description="They’ll receive a secure link to set a password. Each sign-in also needs a one-time code sent to their email.">
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const raw = {
              firstName: fd.get('firstName'),
              lastName: fd.get('lastName'),
              email: fd.get('email'),
              phone: String(fd.get('phone') ?? '').replace(/[\s-]/g, '') || undefined,
              role,
              doctor:
                role === 'DOCTOR'
                  ? { specialization: fd.get('specialization'), registrationNumber: fd.get('registrationNumber'), serviceIds: fd.getAll('serviceIds').map(String) }
                  : undefined,
            };
            const parsed = createStaffSchema.safeParse(raw);
            if (!parsed.success) return setError(`${parsed.error.issues[0]?.path.join('.')}: ${parsed.error.issues[0]?.message}`);
            setBusy(true);
            setError(undefined);
            try {
              const r = await api.post<{ setupLink?: string }>('/staff', parsed.data);
              await qc.invalidateQueries({ queryKey: ['staff'] });
              if (r.setupLink) setSetupLink(r.setupLink);
              else onClose();
            } catch (err) {
              setError(err instanceof ApiError ? err.message : 'Could not invite');
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="First name" htmlFor="firstName">
            <Input id="firstName" name="firstName" required />
          </Field>
          <Field label="Last name" htmlFor="lastName">
            <Input id="lastName" name="lastName" required />
          </Field>
          <Field label="Work email" htmlFor="email" className="sm:col-span-2">
            <Input id="email" name="email" type="email" required />
          </Field>
          <Field label="Mobile (optional)" htmlFor="phone" className="sm:col-span-2" hint="With country code, e.g. +91 98200 00000">
            <Input id="phone" name="phone" type="tel" />
          </Field>
          <Field label="Role" htmlFor="role" className="sm:col-span-2">
            <Select id="role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {assignableRoles(actorRole).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </Select>
          </Field>
          {role === 'DOCTOR' && (
            <>
              <Field label="Specialisation" htmlFor="specialization">
                <Input id="specialization" name="specialization" placeholder="e.g. Prosthodontist" required />
              </Field>
              <Field label="Dental council registration no." htmlFor="registrationNumber">
                <Input id="registrationNumber" name="registrationNumber" required />
              </Field>
              <fieldset className="sm:col-span-2">
                <legend className="mb-2 text-sm font-medium text-ink-700">Services this doctor performs</legend>
                <div className="grid max-h-48 gap-2 overflow-y-auto rounded-xl border border-ink-900/10 p-3 sm:grid-cols-2">
                  {services.isLoading && <Skeleton className="h-16 sm:col-span-2" />}
                  {services.data?.map((s) => (
                    <Checkbox key={s.id} id={`svc-${s.id}`} name="serviceIds" value={s.id} label={s.name} />
                  ))}
                  {services.data?.length === 0 && <p className="text-xs text-ink-400">No services in the catalogue yet. Run the seed or add services first.</p>}
                </div>
                <p className="mt-2 text-xs text-ink-400">Default hours: Mon–Sat 10:00–18:00 with a 13:00–14:00 lunch break. You can change them after inviting.</p>
              </fieldset>
            </>
          )}
          {error && <p className="text-sm text-danger sm:col-span-2">{error}</p>}
          <Button type="submit" variant="ink" loading={busy} className="sm:col-span-2">
            Send invitation
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditDialog({ staff, actorRole, onClose }: { staff: Staff; actorRole: Role; onClose: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();

  async function run(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['staff'] });
      if (done) setNotice(done);
      else onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${staff.firstName} ${staff.lastName}`} description="Changing role or status signs the person out of all sessions.">
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const body: Record<string, string> = {};
            for (const k of ['firstName', 'lastName', 'role', 'status', 'designation', 'department']) {
              const v = String(fd.get(k) ?? '').trim();
              if (v) body[k] = v;
            }
            const phone = String(fd.get('phone') ?? '').replace(/[\s-]/g, '');
            if (phone) body.phone = phone;
            void run(() => api.patch(`/staff/${staff.id}`, body));
          }}
        >
          <Field label="First name" htmlFor="e-first">
            <Input id="e-first" name="firstName" defaultValue={staff.firstName} />
          </Field>
          <Field label="Last name" htmlFor="e-last">
            <Input id="e-last" name="lastName" defaultValue={staff.lastName} />
          </Field>
          <Field label="Mobile" htmlFor="e-phone" className="sm:col-span-2">
            <Input id="e-phone" name="phone" type="tel" defaultValue={staff.phone ?? ''} />
          </Field>
          <Field label="Role" htmlFor="e-role">
            <Select id="e-role" name="role" defaultValue={staff.role} disabled={staff.role === 'DOCTOR'}>
              {(staff.role === 'DOCTOR' ? (['DOCTOR'] as Role[]) : assignableRoles(actorRole).filter((r) => r !== 'DOCTOR')).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
              {/* An older role (Clinic Admin, Nurse, Finance) stays selected so saving other changes doesn't move the person. */}
              {staff.role !== 'DOCTOR' && !(ASSIGNABLE_STAFF_ROLES as readonly Role[]).includes(staff.role) && (
                <option value={staff.role}>{ROLE_LABELS[staff.role]} (no longer offered)</option>
              )}
            </Select>
          </Field>
          <Field label="Status" htmlFor="e-status">
            <Select id="e-status" name="status" defaultValue={staff.status}>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
              <option value="DEACTIVATED">Deactivated</option>
            </Select>
          </Field>
          {staff.role !== 'DOCTOR' && (
            <>
              <Field label="Designation" htmlFor="e-desig">
                <Input id="e-desig" name="designation" defaultValue={staff.staffProfile?.designation ?? ''} />
              </Field>
              <Field label="Department" htmlFor="e-dept">
                <Input id="e-dept" name="department" defaultValue={staff.staffProfile?.department ?? ''} />
              </Field>
            </>
          )}
          {staff.role === 'DOCTOR' && <p className="text-xs text-ink-400 sm:col-span-2">A doctor’s role can’t be changed because their clinical profile and appointments are linked to it. Deactivate the account instead.</p>}
          {error && <p className="text-sm text-danger sm:col-span-2">{error}</p>}
          {notice && (
            <p role="status" className="text-sm text-[#006300] sm:col-span-2">
              {notice}
            </p>
          )}
          <Button type="submit" variant="ink" loading={busy} className="sm:col-span-2">
            Save changes
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface Window {
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
  kind: 'WORK' | 'BREAK';
  label?: string | null;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const toHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMin = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** Weekly availability: one working window and an optional break per day. */
function HoursDialog({ staff, doctorId, onClose }: { staff: Staff; doctorId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useApiQuery<Window[]>(['doctor-windows', doctorId], `/scheduling/doctors/${doctorId}/windows`);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl" title={`Working hours · Dr ${staff.firstName} ${staff.lastName}`} description="Online booking only offers slots inside working hours, outside breaks. Existing appointments are not changed.">
        {q.isLoading ? (
          <Skeleton className="h-72" />
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              const windows: Window[] = [];
              for (let d = 0; d < 7; d++) {
                if (fd.get(`on-${d}`) !== 'on') continue;
                const ws = toMin(String(fd.get(`ws-${d}`))), we = toMin(String(fd.get(`we-${d}`)));
                if (we <= ws) return setError(`${DAYS[d]}: end time must be after start time`);
                windows.push({ dayOfWeek: d, startMinute: ws, endMinute: we, kind: 'WORK' });
                const bs = String(fd.get(`bs-${d}`) ?? ''), be = String(fd.get(`be-${d}`) ?? '');
                if (bs && be) {
                  const b0 = toMin(bs), b1 = toMin(be);
                  if (b1 <= b0 || b0 < ws || b1 > we) return setError(`${DAYS[d]}: the break must sit inside working hours`);
                  windows.push({ dayOfWeek: d, startMinute: b0, endMinute: b1, kind: 'BREAK', label: 'Break' });
                }
              }
              setBusy(true);
              setError(undefined);
              try {
                await api.put(`/scheduling/doctors/${doctorId}/windows`, { windows });
                await qc.invalidateQueries({ queryKey: ['doctor-windows', doctorId] });
                onClose();
              } catch (err) {
                setError(err instanceof ApiError ? err.message : 'Could not save hours');
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="space-y-2">
              {DAYS.map((day, d) => {
                const work = q.data?.find((w) => w.dayOfWeek === d && w.kind === 'WORK');
                const brk = q.data?.find((w) => w.dayOfWeek === d && w.kind === 'BREAK');
                return (
                  <div key={day} className="grid grid-cols-[7rem_1fr] items-center gap-3 rounded-xl border border-ink-900/[0.06] p-3 sm:grid-cols-[7rem_1fr_1fr]">
                    <Checkbox id={`on-${d}`} name={`on-${d}`} defaultChecked={!!work} label={day} />
                    <div className="flex items-center gap-1 text-xs text-ink-500">
                      <Input aria-label={`${day} start`} name={`ws-${d}`} type="time" defaultValue={toHHMM(work?.startMinute ?? 600)} className="h-9" />
                      –
                      <Input aria-label={`${day} end`} name={`we-${d}`} type="time" defaultValue={toHHMM(work?.endMinute ?? 1080)} className="h-9" />
                    </div>
                    <div className="col-span-2 flex items-center gap-1 text-xs text-ink-500 sm:col-span-1">
                      <span className="w-10">Break</span>
                      <Input aria-label={`${day} break start`} name={`bs-${d}`} type="time" defaultValue={brk ? toHHMM(brk.startMinute) : ''} className="h-9" />
                      –
                      <Input aria-label={`${day} break end`} name={`be-${d}`} type="time" defaultValue={brk ? toHHMM(brk.endMinute) : ''} className="h-9" />
                    </div>
                  </div>
                );
              })}
            </div>
            {error && <p className="mt-3 text-sm text-danger">{error}</p>}
            <Button type="submit" variant="ink" loading={busy} className="mt-5 w-full">
              Save working hours
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Sends a staff member a single-use set-password link (24 h). Without email (development) the link is shown to copy. */
function ResetPasswordDialog({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<{ setupLink?: string }>();
  const [copied, setCopied] = useState(false);
  const send = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setResult(await api.post<{ sent: boolean; setupLink?: string }>(`/staff/${staff.id}/password-reset`));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send the link');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Reset password · ${staff.firstName} ${staff.lastName}`} description="They get a single-use link to choose a new password (valid 24 hours). They are signed out everywhere until they do.">
        {!result && (
          <>
            <p className="text-sm text-ink-600">
              The link goes to <span className="font-medium text-ink-900">{staff.email}</span>.
            </p>
            {error && <p className="mt-3 text-sm text-danger" role="alert">{error}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button variant="ink" loading={busy} onClick={() => void send()}>
                <KeyRound /> Send reset link
              </Button>
            </div>
          </>
        )}
        {result && !result.setupLink && (
          <>
            <p className="text-sm text-ink-700" role="status">Reset link emailed to {staff.email}.</p>
            <div className="mt-5 flex justify-end">
              <Button variant="ink" onClick={onClose}>Done</Button>
            </div>
          </>
        )}
        {result?.setupLink && (
          <>
            <p className="text-sm text-ink-700" role="status">Email isn’t set up yet, so copy this link and give it to {staff.firstName} privately (for example in person or by WhatsApp):</p>
            <div className="mt-3 flex items-center gap-2 rounded-xl bg-porcelain-100 p-3">
              <code className="min-w-0 flex-1 truncate text-xs text-ink-700">{result.setupLink}</code>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(result.setupLink!).then(() => setCopied(true));
                }}
              >
                <Copy /> {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <div className="mt-5 flex justify-end">
              <Button variant="ink" onClick={onClose}>Done</Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
