'use client';

import { cn } from '@/lib/utils';

/** FDI two-digit notation. Upper arch 18→11 | 21→28, lower arch 48→41 | 31→38 (patient's right on the viewer's left). */
const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];

const CONDITION: Record<string, { label: string; cls: string }> = {
  HEALTHY: { label: 'Healthy', cls: 'bg-white border-ink-900/15' },
  CARIES: { label: 'Caries', cls: 'bg-red-50 border-red-400' },
  FILLED: { label: 'Filled', cls: 'bg-sky-50 border-sky-500' },
  CROWN: { label: 'Crown', cls: 'bg-champagne-200 border-champagne-600' },
  MISSING: { label: 'Missing', cls: 'bg-porcelain-200 border-dashed border-ink-900/25 opacity-60' },
  IMPLANT: { label: 'Implant', cls: 'bg-ink-900 border-ink-900 text-white' },
  ROOT_CANAL: { label: 'Root canal', cls: 'bg-violet-50 border-violet-500' },
  BRIDGE: { label: 'Bridge', cls: 'bg-champagne-200 border-champagne-500' },
  VENEER: { label: 'Veneer', cls: 'bg-mist-100 border-mist-500' },
  FRACTURED: { label: 'Fractured', cls: 'bg-amber-50 border-amber-500' },
  IMPACTED: { label: 'Impacted', cls: 'bg-porcelain-200 border-ink-900/40' },
  WATCH: { label: 'Watch', cls: 'bg-amber-50 border-amber-400' },
};

export function Odontogram({ teeth }: { teeth: { tooth: number; condition: string; surfaces: string[]; notes?: string | null }[] }) {
  const byTooth = new Map(teeth.map((t) => [t.tooth, t]));
  const row = (list: number[], label: string) => (
    <div>
      <p className="mb-1 text-[0.65rem] tracking-wider text-ink-400 uppercase">{label}</p>
      <div className="grid grid-cols-16 gap-1" style={{ gridTemplateColumns: 'repeat(16, minmax(0, 1fr))' }}>
        {list.map((n, i) => {
          const t = byTooth.get(n);
          const c = CONDITION[t?.condition ?? 'HEALTHY'] ?? CONDITION.HEALTHY!;
          return (
            <div
              key={n}
              title={`${n}: ${c.label}${t?.surfaces.length ? ` (${t.surfaces.join('')})` : ''}${t?.notes ? ` — ${t.notes}` : ''}`}
              className={cn('flex aspect-[3/4] flex-col items-center justify-center rounded-md border-2 text-[0.65rem] font-semibold', c.cls, i === 7 && 'mr-1')}
            >
              {n}
              {t?.surfaces.length ? <span className="text-[0.55rem] font-normal">{t.surfaces.join('')}</span> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
  const present = [...new Set(teeth.map((t) => t.condition))];
  return (
    <figure className="space-y-4">
      {row(UPPER, 'Upper arch')}
      {row(LOWER, 'Lower arch')}
      <figcaption className="flex flex-wrap gap-3 pt-2 text-xs text-ink-500">
        {(present.length ? present : ['HEALTHY']).map((k) => (
          <span key={k} className="flex items-center gap-1.5">
            <span className={cn('size-3 rounded-sm border-2', CONDITION[k]?.cls)} aria-hidden />
            {CONDITION[k]?.label ?? k}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
