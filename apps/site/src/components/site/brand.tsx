import Link from 'next/link';
import { cn } from '@/lib/utils';

/** Monogram: an "ä" whose diaeresis is two gold pearls inside a fine ring. */
export function Monogram({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={cn('size-9', className)} aria-hidden>
      <defs>
        <linearGradient id="mg-gold" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#ecdcb4" />
          <stop offset=".5" stopColor="#d4b87f" />
          <stop offset="1" stopColor="#98763f" />
        </linearGradient>
      </defs>
      <circle cx="24" cy="24" r="22.5" fill="none" stroke="url(#mg-gold)" strokeWidth="1" />
      <circle cx="18.5" cy="14.5" r="1.9" fill="url(#mg-gold)" />
      <circle cx="28.5" cy="14.5" r="1.9" fill="url(#mg-gold)" />
      <text x="24" y="34" textAnchor="middle" fontFamily="Georgia, 'Cormorant Garamond', serif" fontSize="22" fill="currentColor">
        a
      </text>
    </svg>
  );
}

export function Logo({ tone = 'light', className }: { tone?: 'light' | 'dark'; className?: string }) {
  return (
    <Link href="/" className={cn('group flex items-center gap-3', className)} aria-label="äesthetiq foundation — home">
      <Monogram className={tone === 'light' ? 'text-porcelain-50' : 'text-ink-900'} />
      <span className="flex flex-col leading-none">
        <span className={cn('font-display text-[1.55rem] tracking-tight', tone === 'light' ? 'text-porcelain-50' : 'text-ink-900')}>äesthetiq</span>
        <span className={cn('mt-0.5 text-[0.6rem] font-semibold tracking-[0.42em] uppercase', tone === 'light' ? 'text-champagne-300' : 'text-champagne-700')}>
          foundation
        </span>
      </span>
    </Link>
  );
}
