import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginForm } from '@/components/auth/login-form';

export const metadata: Metadata = { title: 'Reception sign in', robots: { index: false, follow: false } };

export default function ReceptionLoginPage() {
  return (
    <Suspense>
      <LoginForm portal="reception" />
    </Suspense>
  );
}
