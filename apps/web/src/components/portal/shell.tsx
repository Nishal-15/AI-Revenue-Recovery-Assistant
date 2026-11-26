'use client';

import { Bell, CalendarCheck, CalendarDays, CalendarPlus, Home, LogOut, MapPin, Phone } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { Logo } from '@/components/site/brand';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api/client';
import { useRequireSession } from '@/lib/api/hooks';
import { NotificationBell } from '@/components/notifications/notification-center';
import { isDemo, site } from '@/lib/site-config';
import { cn } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

const NAV = [
  { href: '/portal', label: 'Overview', Icon: Home },
  { href: '/portal/book', label: 'Request a visit', Icon: CalendarPlus },
  { href: '/portal/appointments', label: 'Appointments', Icon: CalendarDays },
  { href: '/portal/reviews', label: 'Reviews', Icon: CalendarCheck },
  { href: '/portal/notifications', label: 'Reminders', Icon: Bell },
];

export function PortalShell({ children }: { children: ReactNode }) {
  const { ready, user } = useRequireSession('portal');
  const pathname = usePathname();
  const router = useRouter();
  if (!ready || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Skeleton className="h-10 w-48" />
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-porcelain-50">
      <header className="border-b border-ink-900/[0.06] bg-white">
        <div className="container-luxe flex items-center justify-between py-4">
          <Logo tone="dark" />
          <div className="flex items-center gap-4">
            {isDemo && <span className="hidden rounded-full bg-champagne-200 px-3 py-1 text-xs font-semibold text-champagne-700 sm:inline">Demo data</span>}
            <NotificationBell tone="plain" allHref="/portal/notifications" />
            <div className="hidden text-right text-sm sm:block">
              <p className="font-medium text-ink-900">
                {user.firstName} {user.lastName}
              </p>
              <p className="font-mono text-xs text-ink-400">{user.patientCode}</p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                await api.post('/auth/logout').catch(() => undefined);
                useAuth.getState().clear();
                router.replace('/');
              }}
            >
              <LogOut /> <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </div>
        <nav aria-label="Portal" className="container-luxe -mb-px flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {NAV.map(({ href, label, Icon }) => {
            const active = href === '/portal' ? pathname === '/portal' : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cn('flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm whitespace-nowrap', active ? 'border-champagne-500 text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-800')}
              >
                <Icon className="size-4" aria-hidden /> {label}
              </Link>
            );
          })}
        </nav>
      </header>
      <main id="main" className="container-luxe py-10">
        {children}
      </main>
      <footer className="border-t border-ink-900/[0.06] bg-white">
        <div className="container-luxe flex flex-col gap-3 py-6 text-sm text-ink-500 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2">
            <MapPin className="mt-0.5 size-4 shrink-0 text-champagne-600" aria-hidden />
            <span>
              <span className="font-medium text-ink-800">{site.name}</span> · {site.address.street}, {site.address.locality}, {site.address.city} {site.address.postalCode}
            </span>
          </p>
          <a href={site.phoneHref} className="flex shrink-0 items-center gap-2 font-medium text-ink-800 hover:text-champagne-700">
            <Phone className="size-4 text-champagne-600" aria-hidden /> {site.phone}
          </a>
        </div>
      </footer>
    </div>
  );
}
