'use client';

import { usePathname } from 'next/navigation';

/**
 * Staff pages shared between the Super Admin (/admin) and Doctor (/doctor) portals
 * link within the portal they are being viewed in.
 */
export function useAreaBase(): '/admin' | '/doctor' {
  const pathname = usePathname() ?? '';
  return pathname.startsWith('/doctor') ? '/doctor' : '/admin';
}
