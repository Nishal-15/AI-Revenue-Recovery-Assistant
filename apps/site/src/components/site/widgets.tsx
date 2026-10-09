'use client';

import { MapPin, MoveHorizontal } from 'lucide-react';
import { useId, useState } from 'react';
import { mapsQuery, site, whatsappLink } from '@/lib/site-config';
import { cn } from '@/lib/utils';
import { SmileIllustration, type SmileVariant } from './art';

/** Floating WhatsApp button (sits left of the AI concierge launcher). */
export function WhatsAppFab() {
  return (
    <a
      href={whatsappLink()}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat with us on WhatsApp"
      className="fixed right-5 bottom-24 z-30 grid size-14 place-items-center rounded-full bg-[#1f8f5a] text-white shadow-lift transition hover:scale-105 sm:right-6"
    >
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden fill="currentColor">
        <path d="M16 3a13 13 0 0 0-11.2 19.6L3 29l6.6-1.7A13 13 0 1 0 16 3zm0 23.7c-2 0-3.9-.5-5.6-1.5l-.4-.2-3.9 1 1-3.8-.3-.4A10.7 10.7 0 1 1 16 26.7zm5.9-8c-.3-.2-1.9-.9-2.2-1-.3-.1-.5-.2-.7.2-.2.3-.8 1-1 1.2-.2.2-.4.2-.7.1-.3-.2-1.4-.5-2.6-1.6-1-.9-1.6-1.9-1.8-2.2-.2-.3 0-.5.1-.7l.5-.6.3-.5v-.5l-1-2.4c-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.1-1.2 2.8s1.2 3.2 1.4 3.5c.2.2 2.4 3.6 5.7 5 .8.4 1.4.6 1.9.7.8.3 1.5.2 2.1.1.6-.1 1.9-.8 2.2-1.5.3-.7.3-1.4.2-1.5l-.8-.4z" />
      </svg>
    </a>
  );
}

/**
 * Google Maps facade: a light static preview that loads the real (heavy)
 * iframe only on click — keeps Lighthouse performance high and avoids
 * third-party cookies until the visitor opts in.
 */
export function MapFacade({ className }: { className?: string }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <div className={cn('relative overflow-hidden rounded-3xl bg-ink-900', className)}>
      {loaded ? (
        <iframe
          title={`Map to ${site.name}`}
          src={`https://www.google.com/maps?q=${mapsQuery}&output=embed`}
          className="h-full min-h-[22rem] w-full border-0"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
        />
      ) : (
        <button type="button" onClick={() => setLoaded(true)} className="group relative block h-full min-h-[22rem] w-full text-left" aria-label="Load interactive Google Map">
          <svg viewBox="0 0 600 360" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" aria-hidden>
            <rect width="600" height="360" fill="#0f1623" />
            <path d="M-20 250 C120 200 220 300 360 230 S560 180 640 210" stroke="#1f2b3e" strokeWidth="38" fill="none" />
            {[40, 110, 190, 270, 350, 430, 510].map((x) => (
              <path key={x} d={`M${x} -10 L${x + 60} 380`} stroke="#1a2436" strokeWidth="6" />
            ))}
            {[50, 120, 200, 290].map((y) => (
              <path key={y} d={`M-10 ${y} L620 ${y - 40}`} stroke="#1a2436" strokeWidth="5" />
            ))}
            <circle cx="300" cy="170" r="70" fill="#d4b87f" opacity=".08" />
            <circle cx="300" cy="170" r="34" fill="#d4b87f" opacity=".14" />
          </svg>
          <span className="absolute top-1/2 left-1/2 grid size-14 -translate-x-1/2 -translate-y-full place-items-center rounded-full bg-champagne-500 text-ink-950 shadow-glow transition group-hover:scale-110">
            <MapPin className="size-6" />
          </span>
          <span className="glass absolute right-5 bottom-5 left-5 rounded-2xl p-5 text-porcelain-50">
            <span className="block font-display text-xl">{site.address.locality}, {site.address.city}</span>
            <span className="mt-1 block text-sm text-porcelain-200/70">{site.address.street}</span>
            <span className="mt-3 inline-block text-xs font-semibold tracking-widest text-champagne-300 uppercase">Tap to load map →</span>
          </span>
        </button>
      )}
    </div>
  );
}

/** Accessible before/after comparison — keyboard (range input) and pointer. */
export function BeforeAfter({ before, after, title }: { before: SmileVariant; after: SmileVariant; title: string }) {
  const [pos, setPos] = useState(50);
  const id = useId();
  return (
    <div className="relative aspect-[400/260] overflow-hidden rounded-2xl bg-ink-900 select-none">
      <div className="absolute inset-0">
        <SmileIllustration v={after} label={`${id}-after`} />
      </div>
      <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}>
        <SmileIllustration v={before} label={`${id}-before`} />
      </div>
      <div className="pointer-events-none absolute inset-y-0 w-px bg-champagne-300" style={{ left: `${pos}%` }}>
        <span className="absolute top-1/2 left-1/2 grid size-10 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-porcelain-50 text-ink-900 shadow-lift">
          <MoveHorizontal className="size-4" />
        </span>
      </div>
      <span className="absolute top-3 left-3 rounded-full bg-ink-950/60 px-2.5 py-1 text-[0.65rem] font-semibold tracking-widest text-porcelain-100 uppercase backdrop-blur">Before</span>
      <span className="absolute top-3 right-3 rounded-full bg-ink-950/60 px-2.5 py-1 text-[0.65rem] font-semibold tracking-widest text-porcelain-100 uppercase backdrop-blur">After</span>
      <label htmlFor={id} className="sr-only">
        Compare before and after for {title}
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        value={pos}
        onChange={(e) => setPos(Number(e.target.value))}
        className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
      />
    </div>
  );
}

export function ConciergeLauncherHint() {
  return (
    <span className="pointer-events-none absolute -top-2 -right-1 flex size-4">
      <span className="absolute inline-flex size-full animate-ping rounded-full bg-champagne-400 opacity-60" />
      <span className="relative inline-flex size-4 rounded-full bg-champagne-500" />
    </span>
  );
}

