import Link from 'next/link';
import { cn } from '@/lib/utils';

/**
 * The clinic's logo mark (public/brand/logo-mark.png, transparent background).
 * On dark backgrounds (`onDark`) it sits on a white tile so the blue-grey sweep stays legible.
 */
export function Monogram({ className, onDark = false }: { className?: string; onDark?: boolean }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center', onDark ? 'size-10 rounded-xl bg-white p-1 shadow-soft' : 'size-10', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset, already sized */}
      <img src="/brand/logo-mark.png" alt="" width={40} height={40} className="size-full object-contain" />
    </span>
  );
}

export function Logo({ tone = 'light', className }: { tone?: 'light' | 'dark'; className?: string }) {
  return (
    <Link href="/" className={cn('group flex items-center gap-3', className)} aria-label="äesthetiq foundation — home">
      <Monogram onDark={tone === 'light'} />
      <span className="flex flex-col leading-none">
        <span className={cn('font-display text-[1.55rem] tracking-tight', tone === 'light' ? 'text-porcelain-50' : 'text-ink-900')}>äesthetiq</span>
        <span className={cn('mt-0.5 text-[0.6rem] font-semibold tracking-[0.42em] uppercase', tone === 'light' ? 'text-champagne-300' : 'text-champagne-700')}>
          foundation
        </span>
      </span>
    </Link>
  );
}
