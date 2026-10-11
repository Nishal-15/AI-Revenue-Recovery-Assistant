import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginForm } from '@/components/auth/login-form';

export const metadata: Metadata = { title: 'Patient sign in', robots: { index: false } };

export default function PatientLoginPage() {
  return (
    <Suspense>
      <LoginForm portal="patient" />
    </Suspense>
  );
}
