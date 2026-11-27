import type { Metadata } from 'next';
import { Logo } from '@/components/site/brand';
import { MapPin, Phone } from 'lucide-react';
import { clinicWebsiteUrl, site } from '@/lib/site-config';

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main id="main" className="grid min-h-screen lg:grid-cols-[1fr_1.1fr]">
      <aside className="relative hidden overflow-hidden bg-ink-950 p-12 text-porcelain-50 grain lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -top-40 -left-40 size-[36rem] glow [--glow:rgb(184_147_90/0.30)]" aria-hidden />
        <svg className="pointer-events-none absolute right-[-20%] bottom-[-10%] h-[80%] opacity-20" viewBox="0 0 400 400" fill="none" aria-hidden>
          {[60, 100, 140, 180].map((r) => (
            <circle key={r} cx="200" cy="200" r={r} stroke="#d4b87f" strokeWidth="0.6" />
          ))}
        </svg>
        <Logo tone="light" className="relative" />
        <div className="relative max-w-md">
          <p className="font-display text-5xl leading-[1.05]">Trust. Care. Precision. Ever.</p>
          <p className="mt-6 text-porcelain-200/70">Request a visit, see when it’s confirmed, follow your review dates and choose your own reminders — private and always within reach.</p>
        </div>
        <div className="relative space-y-4">
          <address className="space-y-2 text-sm text-porcelain-200/80 not-italic">
            <p className="flex items-start gap-2.5">
              <MapPin className="mt-0.5 size-4 shrink-0 text-champagne-400" aria-hidden />
              <span>
                {site.address.street}, {site.address.locality}, {site.address.city}, {site.address.region} {site.address.postalCode}
              </span>
            </p>
            <p className="flex items-center gap-2.5">
              <Phone className="size-4 shrink-0 text-champagne-400" aria-hidden />
              <a href={site.phoneHref} className="hover:text-porcelain-50">
                {site.phone}
              </a>
            </p>
          </address>
          <p className="text-xs text-porcelain-200/50">Protected by encryption, sign-in codes for staff, and tamper-evident audit logs.</p>
        </div>
      </aside>
      <div className="flex flex-col bg-porcelain-50 px-6 py-10 sm:px-12">
        <div className="flex items-center justify-between lg:justify-end">
          <Logo tone="dark" className="lg:hidden" />
          <a href={clinicWebsiteUrl} className="text-sm text-ink-500 hover:text-ink-900">
            ← Clinic website
          </a>
        </div>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-12">{children}</div>
        <p className="text-center text-xs text-ink-400 lg:hidden">
          {site.address.locality}, {site.address.city} ·{' '}
          <a href={site.phoneHref} className="hover:text-ink-700">
            {site.phone}
          </a>
        </p>
      </div>
    </main>
  );
}
