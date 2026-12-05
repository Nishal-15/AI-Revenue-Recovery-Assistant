import type { Metadata } from 'next';
import { PortalShell } from '@/components/portal/shell';
import { QueryProvider } from '@/lib/api/hooks';

export const metadata: Metadata = { title: 'Patient portal', robots: { index: false, follow: false } };

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return (
    <QueryProvider>
      <PortalShell>{children}</PortalShell>
    </QueryProvider>
  );
}
