import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginForm } from '@/components/auth/login-form';

export const metadata: Metadata = { title: 'Nurse sign in', robots: { index: false } };

export default function NurseLoginPage() {
  return (
    <Suspense>
      <LoginForm portal="nurse" />
    </Suspense>
  );
}
