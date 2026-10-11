import type { Metadata } from 'next';
import { StaffShell } from '@/components/admin/shell';
import { QueryProvider } from '@/lib/api/hooks';

export const metadata: Metadata = { title: { default: 'Doctor · Dental OS', template: '%s · Dental OS' }, robots: { index: false, follow: false } };

export default function DoctorLayout({ children }: { children: React.ReactNode }) {
  return (
    <QueryProvider>
      <StaffShell area="doctor">{children}</StaffShell>
    </QueryProvider>
  );
}
