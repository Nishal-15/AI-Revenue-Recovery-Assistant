'use client';

import { can, ROLE_LABELS, type Permission } from '@aesthetiq/shared';
import { Bell, CalendarClock, CalendarDays, ClipboardList, Inbox, LayoutDashboard, LogOut, Megaphone, Menu, MessageSquare, Receipt, ScrollText, Search, Sofa, Upload, UserCog, Users, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Monogram } from '@/components/site/brand';
import { Skeleton } from '@/components/ui/primitives';
import { api, API_BASE } from '@/lib/api/client';
import { useRequireSession } from '@/lib/api/hooks';
import { isDemo } from '@/lib/site-config';
import { cn, titleCase } from '@/lib/utils';
import { loginPathFor, useAuth } from '@/stores/auth-store';

type NavItem = { href: string; label: string; Icon: typeof LayoutDashboard; perm?: Permission };

/** Super Admin and office staff (Clinic Admin, Receptionist, Finance). */
const ADMIN_NAV: NavItem[] = [
  { href: '/admin', label: 'Dashboard', Icon: LayoutDashboard },
  { href: '/admin/appointments', label: 'Appointments', Icon: CalendarClock, perm: 'appointment:read' },
  { href: '/admin/requests', label: 'Visit requests', Icon: Inbox, perm: 'appointment:read' },
  { href: '/admin/schedule', label: 'Schedule & AI', Icon: CalendarDays, perm: 'appointment:read' },
  { href: '/admin/waiting-room', label: 'Waiting room', Icon: Sofa, perm: 'waiting-room:manage' },
  { href: '/admin/patients', label: 'Patients', Icon: Users, perm: 'patient:search' },
  { href: '/admin/files', label: 'Upload files', Icon: Upload, perm: 'file:upload' },
  { href: '/admin/billing', label: 'Billing', Icon: Receipt, perm: 'billing:read' },
  { href: '/admin/marketing', label: 'Marketing & leads', Icon: Megaphone, perm: 'marketing:ai' },
  { href: '/admin/communications', label: 'Communications', Icon: MessageSquare, perm: 'notification:send' },
  { href: '/admin/staff', label: 'Staff', Icon: UserCog, perm: 'user:manage' },
  { href: '/admin/audit', label: 'Audit log', Icon: ScrollText, perm: 'audit:read' },
];

/** Doctor portal: own diary, own requests, phone lookup, patient records. */
const DOCTOR_NAV: NavItem[] = [
  { href: '/doctor', label: "Today's patients", Icon: LayoutDashboard },
  { href: '/doctor/requests', label: 'Visit requests', Icon: Inbox },
  { href: '/doctor/appointments', label: 'Appointments', Icon: CalendarClock },
  { href: '/doctor/patients', label: 'Patients', Icon: Users },
];

/** Nurse portal: identify the patient and upload documents — nothing else. */
const NURSE_NAV: NavItem[] = [{ href: '/nurse', label: 'Upload documents', Icon: Upload }];

const AREAS = {
  admin: { nav: ADMIN_NAV, home: '/admin', label: 'Dental OS', search: '/admin/patients' },
  doctor: { nav: DOCTOR_NAV, home: '/doctor', label: 'Doctor', search: '/doctor/patients' },
  nurse: { nav: NURSE_NAV, home: '/nurse', label: 'Nurse', search: null },
} as const;
export type StaffArea = keyof typeof AREAS;

interface AdminEvent {
  type: string;
  title: string;
  body?: string;
  link?: string;
  at: string;
}

/** Live admin feed over SSE (fetch-based so the bearer token can be sent). */
function useAdminEvents(enabled: boolean) {
  const [events, setEvents] = useState<AdminEvent[]>([]);
  useEffect(() => {
    if (!enabled || isDemo) return;
    const ctrl = new AbortController();
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/admin/events`, {
          headers: { authorization: `Bearer ${useAuth.getState().accessToken}`, accept: 'text/event-stream' },
          signal: ctrl.signal,
        });
        const reader = res.body?.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (reader) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const chunks = buffer.split('\n\n');
          buffer = chunks.pop() ?? '';
          for (const chunk of chunks) {
            const data = chunk.split('\n').find((l) => l.startsWith('data:'));
            if (data) setEvents((e) => [JSON.parse(data.slice(5)) as AdminEvent, ...e].slice(0, 30));
          }
        }
      } catch {
        /* reconnect on next mount */
      }
    })();
    return () => ctrl.abort();
  }, [enabled]);
  return events;
}

export function AdminShell({ children }: { children: ReactNode }) {
  return <StaffShell area="admin">{children}</StaffShell>;
}

/** Shared chrome for the staff portals; each area has its own navigation and home. */
export function StaffShell({ children, area }: { children: ReactNode; area: StaffArea }) {
  const cfg = AREAS[area];
  const { ready, user } = useRequireSession(area);
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [q, setQ] = useState('');
  const events = useAdminEvents(ready && !!user && can(user.role, 'appointment:read'));

  useEffect(() => setOpen(false), [pathname]);

  if (!ready || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-porcelain-100">
        <Skeleton className="h-10 w-48" />
      </div>
    );
  }

  const items = cfg.nav.filter((n) => !n.perm || can(user.role, n.perm));
  const logout = async () => {
    await api.post('/auth/logout').catch(() => undefined);
    useAuth.getState().clear();
    router.replace(loginPathFor(area));
  };

  return (
    <div className="min-h-screen bg-porcelain-100">
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-ink-950 text-porcelain-100 transition-transform lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex items-center gap-3 px-6 py-6">
          <Monogram className="text-porcelain-50" />
          <div className="leading-tight">
            <p className="font-display text-xl">äesthetiq</p>
            <p className="text-[0.6rem] tracking-[0.3em] text-champagne-300 uppercase">{cfg.label === 'Dental OS' ? 'Dental OS' : `Dental OS · ${cfg.label}`}</p>
          </div>
          <button type="button" className="ml-auto lg:hidden" onClick={() => setOpen(false)} aria-label="Close navigation">
            <X className="size-5" />
          </button>
        </div>
        <nav aria-label="Workspace" className="flex-1 space-y-0.5 overflow-y-auto px-3">
          {items.map(({ href, label, Icon }) => {
            const active = href === cfg.home ? pathname === cfg.home : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cn('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition', active ? 'bg-white/10 text-white' : 'text-porcelain-200/70 hover:bg-white/5 hover:text-white')}
              >
                <Icon className={cn('size-4', active && 'text-champagne-300')} aria-hidden />
                {label}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-white/10 p-4">
          <p className="text-sm font-medium">
            {user.firstName} {user.lastName}
          </p>
          <p className="text-xs text-porcelain-200/60">{ROLE_LABELS[user.role]}</p>
          <button type="button" onClick={logout} className="mt-3 flex items-center gap-2 text-xs text-porcelain-200/70 hover:text-white">
            <LogOut className="size-3.5" /> Sign out
          </button>
        </div>
      </aside>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-ink-900/[0.06] bg-porcelain-100/90 px-4 py-3 backdrop-blur sm:px-8">
          <button type="button" className="lg:hidden" onClick={() => setOpen(true)} aria-label="Open navigation">
            <Menu className="size-5" />
          </button>
          {cfg.search && can(user.role, 'patient:search') && (
            <form
              role="search"
              className="flex max-w-md flex-1 items-center gap-2 rounded-full bg-white px-4 py-2 shadow-soft"
              onSubmit={(e) => {
                e.preventDefault();
                if (q.trim().length >= 2) router.push(`${cfg.search}?q=${encodeURIComponent(q.trim())}`);
              }}
            >
              <Search className="size-4 text-ink-400" aria-hidden />
              <label htmlFor="global-search" className="sr-only">
                Search patients by name, phone or Patient ID
              </label>
              <input id="global-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone, AF-2026-…" className="w-full bg-transparent text-sm focus:outline-none" />
            </form>
          )}
          <div className="ml-auto flex items-center gap-3">
            {isDemo && <span className="hidden rounded-full bg-champagne-200 px-3 py-1 text-xs font-semibold text-champagne-700 sm:inline">Demo data</span>}
            <div className="relative">
              <button type="button" onClick={() => setBellOpen((v) => !v)} className="relative grid size-10 place-items-center rounded-full bg-white shadow-soft" aria-label={`Notifications (${events.length})`} aria-expanded={bellOpen}>
                <Bell className="size-4" />
                {events.length > 0 && <span className="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-danger ring-2 ring-white" />}
              </button>
              {bellOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-2xl bg-white p-2 shadow-lift">
                  {events.length === 0 ? (
                    <p className="p-4 text-sm text-ink-400">{isDemo ? 'Live alerts stream from the API in production.' : 'No new alerts.'}</p>
                  ) : (
                    events.map((e, i) => (
                      <Link key={i} href={e.link ?? cfg.home} className="block rounded-xl p-3 hover:bg-porcelain-100" onClick={() => setBellOpen(false)}>
                        <p className="text-sm font-medium text-ink-900">{e.title}</p>
                        {e.body && <p className="text-xs text-ink-500">{e.body}</p>}
                      </Link>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </header>
        <main id="main" className="px-4 py-8 sm:px-8">
          {children}
        </main>
      </div>
      {open && <div className="fixed inset-0 z-30 bg-ink-950/40 lg:hidden" onClick={() => setOpen(false)} aria-hidden />}
    </div>
  );
}

export function PageTitle({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div>
        <h1 className="text-4xl text-ink-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

const STATUS_TONE: Record<string, 'neutral' | 'gold' | 'success' | 'warning' | 'danger' | 'info' | 'mist'> = {
  PENDING: 'warning',
  CONFIRMED: 'info',
  CHECKED_IN: 'mist',
  IN_PROGRESS: 'gold',
  COMPLETED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
  NO_SHOW: 'danger',
  PAID: 'success',
  ISSUED: 'info',
  PARTIALLY_PAID: 'warning',
  DRAFT: 'neutral',
  VOID: 'neutral',
  REFUNDED: 'neutral',
  PROPOSED: 'warning',
  ACCEPTED: 'info',
  DECLINED: 'danger',
};
export const statusTone = (s: string) => STATUS_TONE[s] ?? 'neutral';
