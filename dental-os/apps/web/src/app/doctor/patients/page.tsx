'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { PatientPicker } from '@/components/admin/patient-picker';
import { PhoneLookup } from '@/components/admin/phone-lookup';
import { PageTitle } from '@/components/admin/shell';
import { Card, Field } from '@/components/ui/primitives';

function DoctorPatientsInner() {
  const params = useSearchParams();
  const router = useRouter();
  return (
    <>
      <PageTitle title="Find a patient" subtitle="Look up a patient by phone number, then open their complete record." />
      <Card className="mb-6 p-6">
        <PhoneLookup base="/doctor" initial={params.get('phone') ?? (params.get('q') && /^[\d\s+()-]+$/.test(params.get('q')!) ? params.get('q')! : '')} />
      </Card>
      <Card className="p-6">
        <Field label="Or search by name or Patient ID" htmlFor="doc-name-search">
          <PatientPicker id="doc-name-search" onChange={(p) => p && router.push(`/doctor/patients/${p.id}`)} />
        </Field>
      </Card>
    </>
  );
}

export default function DoctorPatients() {
  return (
    <Suspense>
      <DoctorPatientsInner />
    </Suspense>
  );
}
