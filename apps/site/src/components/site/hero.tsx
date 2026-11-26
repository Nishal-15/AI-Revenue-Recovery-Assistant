'use client';

import { ArrowRight, Microscope, ScanLine, ShieldCheck, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';

const TRUST = [
  { Icon: ScanLine, label: 'CBCT 3D imaging' },
  { Icon: Microscope, label: 'Microscope precision' },
  { Icon: Sparkles, label: 'Digital smile design' },
];

/**
 * Home hero. The headline is server-rendered and visible immediately (fast LCP);
 * GSAP is imported lazily after hydration to choreograph the decorative layers
 * and the scroll parallax, and is skipped entirely for reduced-motion users.
 */
export function HomeHero() {
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    // Skip on reduced motion and below lg (the visual sits below the fold there): saves main-thread time on phones.
    if (!root.current || window.matchMedia('(prefers-reduced-motion: reduce), (max-width: 1023px)').matches) return;
    let ctx: { revert: () => void } | undefined;
    let cancelled = false;
    (async () => {
      const [{ gsap }, { ScrollTrigger }] = await Promise.all([import('gsap'), import('gsap/ScrollTrigger')]);
      if (cancelled || !root.current) return;
      gsap.registerPlugin(ScrollTrigger);
      ctx = gsap.context(() => {
        const tl = gsap.timeline({ defaults: { ease: 'expo.out' } });
        tl.from('[data-hero="ring"]', { scale: 0.6, opacity: 0, rotate: -40, duration: 2.2, stagger: 0.12 })
          .from('[data-hero="pearl"]', { scale: 0.3, opacity: 0, duration: 1.8 }, 0.2)
          .from('[data-hero="fade"]', { y: 24, opacity: 0, duration: 1.2, stagger: 0.1 }, 0.25)
          .from('[data-hero="card"]', { y: 50, opacity: 0, duration: 1.4, stagger: 0.15 }, 0.6);

        gsap.to('[data-hero="ring"]', { rotate: '+=360', duration: 120, ease: 'none', repeat: -1 });
        gsap.to('[data-hero="visual"]', {
          yPercent: 18,
          ease: 'none',
          scrollTrigger: { trigger: root.current, start: 'top top', end: 'bottom top', scrub: true },
        });
        gsap.to('[data-hero="card"]', {
          yPercent: (i: number) => -20 - i * 25,
          ease: 'none',
          scrollTrigger: { trigger: root.current, start: 'top top', end: 'bottom top', scrub: true },
        });
      }, root);
    })();
    return () => {
      cancelled = true;
      ctx?.revert();
    };
  }, []);

  return (
    <section ref={root} className="relative isolate min-h-[100svh] overflow-hidden bg-ink-950 text-porcelain-50 grain">
      {/* atmosphere */}
      <div className="pointer-events-none absolute inset-0 -z-10" aria-hidden>
        <div className="absolute top-[-20%] left-[-10%] size-[46rem] glow [--glow:rgb(184_147_90/0.20)]" />
        <div className="absolute right-[-15%] bottom-[-25%] size-[40rem] glow [--glow:rgb(111_150_144/0.24)]" />
        <div className="absolute inset-0 bg-[linear-gradient(to_bottom,transparent_60%,#06090f)]" />
      </div>

      <div className="container-luxe grid min-h-[100svh] items-center gap-14 pt-32 pb-20 lg:grid-cols-[1.1fr_1fr] lg:pt-28">
        <div className="relative z-10">
          <p data-hero="fade" className="eyebrow mb-7 flex items-center gap-3 text-champagne-400">
            <span className="h-px w-10 bg-champagne-500" aria-hidden /> Luxury dentistry · Kilpauk, Chennai
          </p>
          <h1 className="text-[3.1rem] leading-[0.98] sm:text-7xl lg:text-[5.6rem]">
            The art &amp; science
            <br />
            of an <em className="text-gold italic">exceptional</em>
            <br />
            smile.
          </h1>
          <p data-hero="fade" className="mt-8 max-w-xl text-lg leading-relaxed text-porcelain-200/75">
            Smile design, implants, aligners and microscope dentistry — planned digitally, previewed before treatment, and delivered with
            unhurried, five-star care.
          </p>
          <div data-hero="fade" className="mt-10 flex flex-wrap gap-3">
            <Button asChild variant="gold" size="lg">
              <Link href="/book">
                Book a consultation <ArrowRight aria-hidden />
              </Link>
            </Button>
            <Button asChild variant="outline-light" size="lg">
              <Link href="/services">Explore treatments</Link>
            </Button>
          </div>
          <ul data-hero="fade" className="mt-12 flex flex-wrap gap-x-8 gap-y-3 text-sm text-porcelain-200/70">
            {TRUST.map(({ Icon, label }) => (
              <li key={label} className="flex items-center gap-2">
                <Icon className="size-4 text-champagne-400" aria-hidden /> {label}
              </li>
            ))}
          </ul>
        </div>

        {/* visual */}
        <div data-hero="visual" className="relative mx-auto aspect-square w-full max-w-[34rem]" aria-hidden>
          <svg viewBox="0 0 500 500" className="absolute inset-0 h-full w-full">
            <defs>
              <linearGradient id="hero-gold" x1="0" x2="1" y1="0" y2="1">
                <stop offset="0" stopColor="#f1e5c8" />
                <stop offset=".5" stopColor="#d4b87f" />
                <stop offset="1" stopColor="#98763f" />
              </linearGradient>
            </defs>
            {[230, 190, 150, 110].map((r, i) => (
              <g key={r} data-hero="ring" style={{ transformOrigin: '250px 250px' }}>
                <circle cx="250" cy="250" r={r} fill="none" stroke="url(#hero-gold)" strokeOpacity={0.5 - i * 0.08} strokeWidth={i === 0 ? 0.8 : 0.6} strokeDasharray={i % 2 ? '2 6' : undefined} />
                <circle cx={250 + r} cy="250" r={i === 0 ? 3 : 2} fill="#d4b87f" />
              </g>
            ))}
          </svg>
          <div
            data-hero="pearl"
            className="absolute top-1/2 left-1/2 size-[44%] -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{
              background: 'radial-gradient(circle at 32% 28%, #ffffff 0%, #f4efe4 18%, #d9cdb5 45%, #8b7b5e 75%, #2a2418 100%)',
              boxShadow: '0 40px 120px -20px rgb(212 184 127 / 0.45), inset -20px -30px 60px rgb(0 0 0 / 0.35)',
            }}
          />
          <div data-hero="card" className="glass absolute top-[6%] left-[-4%] w-56 rounded-2xl p-4 lg:animate-float">
            <p className="text-[0.65rem] font-semibold tracking-[0.2em] text-champagne-300 uppercase">See it first</p>
            <p className="mt-1.5 font-display text-xl leading-tight">Preview your new smile before treatment</p>
          </div>
          <div data-hero="card" className="glass absolute top-[48%] right-[-6%] w-52 rounded-2xl p-4 lg:animate-float [animation-delay:-3s]">
            <p className="text-[0.65rem] font-semibold tracking-[0.2em] text-champagne-300 uppercase">Precision</p>
            <p className="mt-1.5 font-display text-xl leading-tight">Implants planned in 3D, placed with guides</p>
          </div>
          <div data-hero="card" className="glass absolute bottom-[2%] left-[10%] flex w-60 items-center gap-3 rounded-2xl p-4 lg:animate-float [animation-delay:-6s]">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-champagne-500/20 text-champagne-300">
              <ShieldCheck className="size-5" />
            </span>
            <p className="text-sm leading-snug text-porcelain-100">Your records, encrypted &amp; in your pocket</p>
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-8 hidden justify-center lg:flex" aria-hidden>
        <span className="h-12 w-px animate-pulse bg-gradient-to-b from-champagne-400 to-transparent" />
      </div>
    </section>
  );
}
