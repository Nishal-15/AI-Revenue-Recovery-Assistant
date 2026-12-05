'use client';

import { patientUpdateSchema } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/radix';
import { api, ApiError } from '@/lib/api/client';

export interface EditablePatient {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email?: string | null;
  dateOfBirth?: string | null;
  gender: string;
  bloodGroup?: string | null;
  addressLine?: string | null;
  city?: string | null;
  postalCode?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
}

const TEXT_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'dateOfBirth', 'gender', 'bloodGroup', 'addressLine', 'city', 'postalCode', 'emergencyContactName', 'emergencyContactPhone'] as const;

/** Edit demographics. Only changed fields are sent; the Patient ID never changes. */
export function PatientEditDialog({ patient, onClose }: { patient: EditablePatient; onClose: () => void }) {
  const qc = useQueryClient();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const initial = (k: (typeof TEXT_FIELDS)[number]) => {
    const v = patient[k];
    return k === 'dateOfBirth' && v ? String(v).slice(0, 10) : (v ?? '');
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl" title="Edit patient details" description="Changes are recorded in the audit log.">
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const changed: Record<string, string> = {};
            for (const k of TEXT_FIELDS) {
              let v = String(fd.get(k) ?? '').trim();
              if (k === 'phone' || k === 'emergencyContactPhone') v = v.replace(/[\s-]/g, '');
              if (v && v !== initial(k)) changed[k] = v;
            }
            if (!Object.keys(changed).length) return onClose();
            const parsed = patientUpdateSchema.safeParse(changed);
            if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
            setBusy(true);
            setErrors({});
            try {
              await api.patch(`/patients/${patient.id}`, parsed.data);
              await Promise.all([qc.invalidateQueries({ queryKey: ['patient', patient.id] }), qc.invalidateQueries({ queryKey: ['patients'] })]);
              onClose();
            } catch (err) {
              setErrors({ form: err instanceof ApiError ? err.message : 'Could not save' });
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="First name" htmlFor="pe-firstName" error={errors.firstName}>
            <Input id="pe-firstName" name="firstName" defaultValue={initial('firstName')} />
          </Field>
          <Field label="Last name" htmlFor="pe-lastName" error={errors.lastName}>
            <Input id="pe-lastName" name="lastName" defaultValue={initial('lastName')} />
          </Field>
          <Field label="Mobile" htmlFor="pe-phone" error={errors.phone}>
            <Input id="pe-phone" name="phone" type="tel" defaultValue={initial('phone')} />
          </Field>
          <Field label="Email" htmlFor="pe-email" error={errors.email}>
            <Input id="pe-email" name="email" type="email" defaultValue={initial('email')} />
          </Field>
          <Field label="Date of birth" htmlFor="pe-dob" error={errors.dateOfBirth}>
            <Input id="pe-dob" name="dateOfBirth" type="date" defaultValue={initial('dateOfBirth')} />
          </Field>
          <Field label="Gender" htmlFor="pe-gender">
            <Select id="pe-gender" name="gender" defaultValue={initial('gender')}>
              <option value="FEMALE">Female</option>
              <option value="MALE">Male</option>
              <option value="OTHER">Other</option>
              <option value="UNDISCLOSED">Prefer not to say</option>
            </Select>
          </Field>
          <Field label="Blood group" htmlFor="pe-blood">
            <Select id="pe-blood" name="bloodGroup" defaultValue={initial('bloodGroup')}>
              <option value="">Unknown</option>
              {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((g) => (
                <option key={g}>{g}</option>
              ))}
            </Select>
          </Field>
          <Field label="City" htmlFor="pe-city" error={errors.city}>
            <Input id="pe-city" name="city" defaultValue={initial('city')} />
          </Field>
          <Field label="Address" htmlFor="pe-address" error={errors.addressLine}>
            <Input id="pe-address" name="addressLine" defaultValue={initial('addressLine')} />
          </Field>
          <Field label="PIN code" htmlFor="pe-pin" error={errors.postalCode}>
            <Input id="pe-pin" name="postalCode" defaultValue={initial('postalCode')} />
          </Field>
          <Field label="Emergency contact" htmlFor="pe-ecn" error={errors.emergencyContactName}>
            <Input id="pe-ecn" name="emergencyContactName" defaultValue={initial('emergencyContactName')} />
          </Field>
          <Field label="Emergency contact mobile" htmlFor="pe-ecp" error={errors.emergencyContactPhone}>
            <Input id="pe-ecp" name="emergencyContactPhone" type="tel" defaultValue={initial('emergencyContactPhone')} />
          </Field>
          {errors.form && <p className="text-sm text-danger sm:col-span-2">{errors.form}</p>}
          <Button type="submit" variant="ink" loading={busy} className="sm:col-span-2">
            Save changes
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
