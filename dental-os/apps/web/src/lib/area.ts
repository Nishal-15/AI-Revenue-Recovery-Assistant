'use client';

import { usePathname } from 'next/navigation';

export type StaffBase = '/admin' | '/reception' | '/doctor';

/** The staff area a path belongs to. */
export function areaBaseOf(pathname: string): StaffBase {
  if (pathname.startsWith('/doctor')) return '/doctor';
  if (pathname.startsWith('/reception')) return '/reception';
  return '/admin';
}

/**
 * Staff pages shared between the Super Admin (/admin), Reception (/reception) and Doctor (/doctor)
 * portals link within the portal they are being viewed in.
 */
export function useAreaBase(): StaffBase {
  return areaBaseOf(usePathname() ?? '');
}

/** A link stored as an admin address (e.g. in a notification) opened from another staff area. */
export function inArea(link: string, base: StaffBase): string {
  return base !== '/admin' && (link === '/admin' || link.startsWith('/admin/')) ? `${base}${link.slice('/admin'.length)}` : link;
}
