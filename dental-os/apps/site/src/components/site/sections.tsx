import { ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { site, whatsappLink } from '@/lib/site-config';
import { cn } from '@/lib/utils';
import { Reveal } from './motion';

export function JsonLd({ data }: { data: object | object[] }) {
  return (
    <script
      type="application/ld+json"
      // JSON.stringify output with < escaped cannot break out of the script tag.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  );
}

export function SectionHeading({
  eyebrow,
  title,
  intro,
  align = 'left',
  tone = 'dark',
  className,
}: {
  eyebrow?: string;
  title: ReactNode;
  intro?: ReactNode;
  align?: 'left' | 'center';
  tone?: 'dark' | 'light';
  className?: string;
}) {
  return (
    <Reveal className={cn('max-w-3xl', align === 'center' && 'mx-auto text-center', className)}>
      {eyebrow && <p className={cn('eyebrow mb-5', tone === 'light' ? 'text-champagne-400' : 'text-champagne-700')}>{eyebrow}</p>}
      <h2 className={cn('text-4xl leading-[1.05] sm:text-5xl lg:text-[3.6rem]', tone === 'light' ? 'text-porcelain-50' : 'text-ink-900')}>{title}</h2>
      {intro && <p className={cn('mt-6 text-lg leading-relaxed', tone === 'light' ? 'text-porcelain-200/75' : 'text-ink-500')}>{intro}</p>}
    </Reveal>
  );
}

/** Dark, atmospheric hero for inner pages. */
export function PageHero({ eyebrow, title, intro, children }: { eyebrow: string; title: ReactNode; intro?: ReactNode; children?: ReactNode }) {
  return (
    <section className="relative overflow-hidden bg-ink-950 pt-40 pb-24 text-porcelain-50 grain sm:pt-48 sm:pb-28">
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        <div className="absolute -top-32 right-[-10%] size-[38rem] glow [--glow:rgb(184_147_90/0.24)]" />
        <div className="absolute bottom-[-30%] left-[-10%] size-[30rem] glow [--glow:rgb(111_150_144/0.20)]" />
        <svg className="absolute top-1/2 right-[6%] hidden h-[130%] -translate-y-1/2 opacity-[0.12] lg:block" viewBox="0 0 400 400" fill="none">
          {[60, 100, 140, 180].map((r) => (
            <circle key={r} cx="200" cy="200" r={r} stroke="#d4b87f" strokeWidth="0.6" />
          ))}
        </svg>
      </div>
      <div className="container-luxe relative">
        <p className="eyebrow mb-6 text-champagne-400">{eyebrow}</p>
        <h1 className="max-w-4xl text-5xl leading-[1.02] sm:text-6xl lg:text-7xl">{title}</h1>
        {intro && <p className="mt-7 max-w-2xl text-lg leading-relaxed text-porcelain-200/75">{intro}</p>}
        {children && <div className="mt-10">{children}</div>}
      </div>
    </section>
  );
}

export function CtaBand({ title = 'Your smile, considered.', text = 'Book an unhurried consultation, or ask our concierge anything on WhatsApp.' }: { title?: string; text?: string }) {
  return (
    <section className="relative overflow-hidden bg-ink-900 py-24 text-porcelain-50 grain">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60rem_30rem_at_80%_120%,rgb(212_184_127/0.22),transparent)]" aria-hidden />
      <div className="container-luxe relative flex flex-col items-start justify-between gap-10 lg:flex-row lg:items-end">
        <Reveal className="max-w-2xl">
          <p className="eyebrow mb-5 text-champagne-400">Begin</p>
          <h2 className="text-5xl leading-[1.04] sm:text-6xl">{title}</h2>
          <p className="mt-6 text-lg text-porcelain-200/75">{text}</p>
        </Reveal>
        <Reveal delay={0.1} className="flex flex-wrap gap-3">
          <Button asChild variant="gold" size="lg">
            <Link href="/book">Book a consultation</Link>
          </Button>
          <Button asChild variant="outline-light" size="lg">
            <a href={whatsappLink()} target="_blank" rel="noopener noreferrer">
              WhatsApp concierge <ArrowUpRight aria-hidden />
            </a>
          </Button>
        </Reveal>
      </div>
    </section>
  );
}

export function FactsRow({ facts, tone = 'light' }: { facts: { label: string; value: string }[]; tone?: 'light' | 'dark' }) {
  return (
    <dl className={cn('grid gap-px overflow-hidden rounded-2xl sm:grid-cols-3', tone === 'dark' ? 'bg-white/10' : 'bg-ink-900/[0.07]')}>
      {facts.map((f) => (
        <div key={f.label} className={cn('p-6', tone === 'dark' ? 'bg-ink-900' : 'bg-white')}>
          <dt className={cn('eyebrow', tone === 'dark' ? 'text-champagne-400' : 'text-champagne-700')}>{f.label}</dt>
          <dd className={cn('mt-2 font-display text-2xl', tone === 'dark' ? 'text-porcelain-50' : 'text-ink-900')}>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PhoneLink({ className }: { className?: string }) {
  return (
    <a href={site.phoneHref} className={className}>
      {site.phone}
    </a>
  );
}
