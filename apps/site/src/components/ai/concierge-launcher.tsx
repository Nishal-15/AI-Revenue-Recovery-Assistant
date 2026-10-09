'use client';

import { Sparkles } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useState } from 'react';

// The chat panel (and its code) loads only when a visitor opens it.
const ConciergePanel = dynamic(() => import('./concierge-panel'), { ssr: false });

export function ConciergeLauncher() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setMounted(true);
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        aria-controls="concierge-panel"
        className="fixed right-5 bottom-6 z-40 flex h-14 items-center gap-2 rounded-full bg-ink-900 pr-5 pl-4 text-porcelain-50 shadow-lift ring-1 ring-champagne-500/40 transition hover:bg-ink-800 sm:right-6"
      >
        <span className="grid size-8 place-items-center rounded-full bg-gradient-to-br from-champagne-300 to-champagne-600 text-ink-950">
          <Sparkles className="size-4" aria-hidden />
        </span>
        <span className="text-sm font-medium">{open ? 'Close concierge' : 'Ask Aria'}</span>
      </button>
      {mounted && <ConciergePanel open={open} onClose={() => setOpen(false)} />}
    </>
  );
}
