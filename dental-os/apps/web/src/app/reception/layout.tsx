import type { Metadata } from 'next';
import { StaffShell } from '@/components/admin/shell';
import { QueryProvider } from '@/lib/api/hooks';

export const metadata: Metadata = { title: { default: 'Reception · Dental OS', template: '%s · Dental OS' }, robots: { index: false, follow: false } };

/** Reception (front desk): receptionists sign in at /reception/login and work here. */
export default function ReceptionLayout({ children }: { children: React.ReactNode }) {
  return (
    <QueryProvider>
      <StaffShell area="reception">{children}</StaffShell>
    </QueryProvider>
  );
}
