'use client';

import { LazyMotion, m, useReducedMotion, type Variants } from 'framer-motion';
import type { ReactNode } from 'react';

// Animation features are code-split and loaded after hydration (~15 kB instead of ~50 kB up front).
const loadFeatures = () => import('./motion-features').then((r) => r.default);

export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={loadFeatures} strict>
      {children}
    </LazyMotion>
  );
}

const variants: Variants = {
  hidden: { opacity: 0, y: 28, filter: 'blur(6px)' },
  show: (delay: number = 0) => ({
    opacity: 1,
    y: 0,
    filter: 'blur(0px)',
    transition: { duration: 0.9, ease: [0.22, 1, 0.36, 1], delay },
  }),
};

/** Fades content up as it scrolls into view; honours prefers-reduced-motion. */
export function Reveal({ children, delay = 0, className, as = 'div' }: { children: ReactNode; delay?: number; className?: string; as?: 'div' | 'li' | 'section' }) {
  const reduce = useReducedMotion();
  const Comp = m[as];
  if (reduce) return <Comp className={className}>{children}</Comp>;
  return (
    <Comp
      className={className}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, margin: '-12% 0px' }}
      variants={variants}
      custom={delay}
      style={{ willChange: 'transform, opacity' }}
    >
      {children}
    </Comp>
  );
}

export function Stagger({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <m.div className={className} initial="hidden" whileInView="show" viewport={{ once: true, margin: '-10% 0px' }} transition={{ staggerChildren: 0.09 }}>
      {children}
    </m.div>
  );
}

export function StaggerItem({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <m.div className={className} variants={variants}>
      {children}
    </m.div>
  );
}
