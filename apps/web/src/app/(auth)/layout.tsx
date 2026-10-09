import type { Metadata } from 'next';
import { Logo } from '@/components/site/brand';
import { websiteUrl } from '@/lib/site-config';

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
          <p className="font-display text-5xl leading-[1.05]">Your care, beautifully organised.</p>
          <p className="mt-6 text-porcelain-200/70">Appointments, treatment plans, prescriptions, X-rays and invoices — encrypted and always within reach.</p>
        </div>
        <p className="relative text-xs text-porcelain-200/50">Protected by encryption, two-factor authentication for staff, and tamper-evident audit logs.</p>
      </aside>
      <div className="flex flex-col bg-porcelain-50 px-6 py-10 sm:px-12">
        <div className="flex items-center justify-between lg:justify-end">
          <Logo tone="dark" className="lg:hidden" />
          <a href={websiteUrl} className="text-sm text-ink-500 hover:text-ink-900">
            ← Clinic website
          </a>
        </div>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-12">{children}</div>
      </div>
    </main>
  );
}
