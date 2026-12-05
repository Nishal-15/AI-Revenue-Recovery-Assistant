'use client';

import { can } from '@aesthetiq/shared';
import dynamic from 'next/dynamic';
import { EmptyState, Skeleton } from '@/components/ui/primitives';
import { useAuth } from '@/stores/auth-store';

// Browser only (charts, a 3-D visual, a live Supabase session) and loaded only when opened.
const RecoveryWorkspace = dynamic(() => import('@/components/recovery/recovery-workspace'), {
  ssr: false,
  loading: () => <Skeleton className="h-[70vh] rounded-3xl" />,
});

/** Revenue Recovery — Super Admin, Doctor and Receptionist. */
export default function RevenueRecoveryPage() {
  const role = useAuth((s) => s.user!.role);
  if (!can(role, 'recovery:use')) return <EmptyState title="Not permitted" description="Your role can’t open Revenue Recovery." />;
  return <RecoveryWorkspace />;
}
