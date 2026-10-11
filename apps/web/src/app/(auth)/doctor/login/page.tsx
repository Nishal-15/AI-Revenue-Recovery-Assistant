import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginForm } from '@/components/auth/login-form';

export const metadata: Metadata = { title: 'Doctor sign in', robots: { index: false } };

export default function DoctorLoginPage() {
  return (
    <Suspense>
      <LoginForm portal="doctor" />
    </Suspense>
  );
}
