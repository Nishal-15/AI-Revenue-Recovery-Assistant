'use client';

import { CalendarHeart, Menu, Phone, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { nav, portalUrl, site } from '@/lib/site-config';
import { cn } from '@/lib/utils';
import { Logo } from './brand';

/** Pages whose hero is dark — the header starts transparent over them. */
const DARK_HERO = /^\/($|about|services|doctors|technology|smile-gallery|testimonials|virtual-consultation|emergency|blog$)/;

export function SiteHeader() {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const overDark = DARK_HERO.test(pathname) && !scrolled;

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
  }, [open]);

  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-40 transition-all duration-500 ease-[var(--ease-luxe)]',
        scrolled ? 'border-b border-ink-900/[0.06] bg-porcelain-50/85 py-3 backdrop-blur-xl' : 'py-5',
      )}
    >
      <div className="container-luxe flex items-center justify-between gap-6">
        <Logo tone={overDark ? 'light' : 'dark'} />

        <nav aria-label="Main" className="hidden items-center gap-6 xl:flex">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'relative whitespace-nowrap text-[0.84rem] font-medium tracking-wide transition-colors after:absolute after:-bottom-1.5 after:left-0 after:h-px after:w-full after:origin-left after:scale-x-0 after:bg-champagne-500 after:transition-transform after:duration-300 hover:after:scale-x-100',
                overDark ? 'text-porcelain-100/85 hover:text-white' : 'text-ink-600 hover:text-ink-900',
                pathname.startsWith(item.href) && 'after:scale-x-100',
              )}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <a
            href={site.phoneHref}
            className={cn('hidden items-center gap-2 rounded-full px-3 py-2 text-sm font-medium whitespace-nowrap 2xl:flex', overDark ? 'text-porcelain-100' : 'text-ink-700')}
          >
            <Phone className="size-4" aria-hidden /> {site.phone}
          </a>
          <a
            href={`${portalUrl}/`}
            className={cn('hidden px-3 text-sm font-medium whitespace-nowrap sm:block', overDark ? 'text-porcelain-100/85 hover:text-white' : 'text-ink-600 hover:text-ink-900')}
          >
            Patient login
          </a>
          <Button asChild variant="gold" size="sm" className="hidden sm:inline-flex">
            <Link href="/book">
              <CalendarHeart aria-hidden /> Book a visit
            </Link>
          </Button>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className={cn('grid size-10 place-items-center rounded-full xl:hidden', overDark ? 'text-white' : 'text-ink-900')}
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? 'Close menu' : 'Open menu'}
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </div>

      <div
        id="mobile-menu"
        hidden={!open}
        className="fixed inset-x-0 top-[68px] bottom-0 z-40 overflow-y-auto bg-ink-950/98 px-6 py-8 backdrop-blur-xl xl:hidden"
      >
        <nav aria-label="Mobile" className="flex flex-col">
          {nav.map((item) => (
            <Link key={item.href} href={item.href} className="border-b border-white/8 py-4 font-display text-3xl text-porcelain-50">
              {item.label}
            </Link>
          ))}
          <Link href="/emergency" className="border-b border-white/8 py-4 font-display text-3xl text-champagne-300">
            Emergency care
          </Link>
        </nav>
        <div className="mt-8 grid gap-3">
          <Button asChild variant="gold" size="lg">
            <Link href="/book">Book a visit</Link>
          </Button>
          <Button asChild variant="outline-light" size="lg">
            <a href={`${portalUrl}/`}>Patient login</a>
          </Button>
        </div>
      </div>
    </header>
  );
}
