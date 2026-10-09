import { Mail, MapPin, Phone } from 'lucide-react';
import Link from 'next/link';
import { services } from '@/content/services';
import { site, whatsappLink } from '@/lib/site-config';
import { Logo } from './brand';

export function SiteFooter() {
  return (
    <footer className="relative overflow-hidden bg-ink-950 text-porcelain-200 grain">
      <div className="pointer-events-none absolute -top-40 left-1/2 h-80 w-[60rem] -translate-x-1/2 glow [--glow:rgb(184_147_90/0.20)]" aria-hidden />
      <div className="container-luxe relative grid gap-12 py-20 md:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1.2fr]">
        <div className="space-y-6">
          <Logo tone="light" />
          <p className="max-w-xs text-sm leading-relaxed text-porcelain-200/70">{site.description}</p>
          <div className="flex gap-3 text-xs">
            {Object.entries(site.social).map(([k, href]) => (
              <a key={k} href={href} rel="noopener noreferrer" target="_blank" className="rounded-full border border-white/12 px-3 py-1.5 capitalize text-porcelain-200/80 hover:border-champagne-400 hover:text-champagne-300">
                {k}
              </a>
            ))}
          </div>
        </div>

        <div>
          <h2 className="eyebrow mb-5 font-sans text-champagne-400">Treatments</h2>
          <ul className="space-y-2.5 text-sm">
            {services.slice(0, 8).map((s) => (
              <li key={s.slug}>
                <Link href={`/services/${s.slug}`} className="text-porcelain-200/75 hover:text-white">
                  {s.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className="eyebrow mb-5 font-sans text-champagne-400">Clinic</h2>
          <ul className="space-y-2.5 text-sm">
            {[
              ['/about', 'About us'],
              ['/doctors', 'Meet the doctors'],
              ['/technology', 'Technology'],
              ['/smile-gallery', 'Smile gallery'],
              ['/virtual-consultation', 'Virtual consultation'],
              ['/emergency', 'Emergency care'],
              ['/blog', 'Journal'],
              ['/login', 'Patient portal'],
            ].map(([href, label]) => (
              <li key={href}>
                <Link href={href} className="text-porcelain-200/75 hover:text-white">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-5 text-sm">
          <h2 className="eyebrow font-sans text-champagne-400">Visit</h2>
          <address className="flex gap-3 not-italic text-porcelain-200/80">
            <MapPin className="mt-0.5 size-4 shrink-0 text-champagne-400" aria-hidden />
            <span>
              {site.address.street}
              <br />
              {site.address.locality}, {site.address.city} {site.address.postalCode}
            </span>
          </address>
          <a href={site.phoneHref} className="flex items-center gap-3 text-porcelain-200/80 hover:text-white">
            <Phone className="size-4 text-champagne-400" aria-hidden /> {site.phone}
          </a>
          <a href={`mailto:${site.email}`} className="flex items-center gap-3 text-porcelain-200/80 hover:text-white">
            <Mail className="size-4 text-champagne-400" aria-hidden /> {site.email}
          </a>
          <ul className="space-y-1 border-t border-white/10 pt-4 text-porcelain-200/70">
            {site.hours.map((h) => (
              <li key={h.days} className="flex justify-between gap-4">
                <span>{h.days}</span>
                <span className="text-porcelain-100">{h.time}</span>
              </li>
            ))}
          </ul>
          <a href={whatsappLink()} target="_blank" rel="noopener noreferrer" className="inline-block text-champagne-300 underline decoration-champagne-500/50 underline-offset-4">
            Message us on WhatsApp
          </a>
        </div>
      </div>
      <div className="hairline" />
      <div className="container-luxe flex flex-col gap-3 py-6 text-xs text-porcelain-200/50 md:flex-row md:items-center md:justify-between">
        <p>© {new Date().getFullYear()} {site.legalName}. All rights reserved.</p>
        <nav aria-label="Legal" className="flex flex-wrap gap-5">
          <Link href="/privacy-policy" className="hover:text-porcelain-100">Privacy policy</Link>
          <Link href="/data-retention" className="hover:text-porcelain-100">Data retention</Link>
          <Link href="/terms" className="hover:text-porcelain-100">Terms of use</Link>
        </nav>
      </div>
    </footer>
  );
}
