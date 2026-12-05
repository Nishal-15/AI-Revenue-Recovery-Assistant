import type { Metadata } from 'next';
import { AdminShell } from '@/components/admin/shell';
import { QueryProvider } from '@/lib/api/hooks';

export const metadata: Metadata = { title: 'Dental OS', robots: { index: false, follow: false } };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <QueryProvider>
      <AdminShell>{children}</AdminShell>
    </QueryProvider>
  );
}
