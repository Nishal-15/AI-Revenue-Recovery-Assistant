import type { ServiceContent } from '@/content/services';
import { cn, initials } from '@/lib/utils';

/**
 * Line-art iconography in the brand's fine-stroke style (no icon font, no images:
 * crisp at any size and zero extra requests).
 */
export function ServiceGlyph({ icon, className }: { icon: ServiceContent['icon']; className?: string }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const tooth = 'M24 9c-4-3-11-3-13 3-2 5 0 10 2 15 1 5 1 12 4 12 3 0 3-8 7-8s4 8 7 8c3 0 3-7 4-12 2-5 4-10 2-15-2-6-9-6-13-3z';
  const paths: Record<ServiceContent['icon'], React.ReactNode> = {
    consult: (<><path d={tooth} {...common} /><circle cx="36" cy="36" r="6" {...common} /><path d="M40.5 40.5 44 44" {...common} /></>),
    smile: (<><path d="M10 24c4 9 24 9 28 0" {...common} /><path d="M14 26.5v3M19 28v3.5M24 28.5v4M29 28v3.5M34 26.5v3" {...common} /><circle cx="24" cy="24" r="18" {...common} strokeDasharray="2 3" /></>),
    sparkle: (<><path d={tooth} {...common} /><path d="M38 6v6M35 9h6M40 18v4M38 20h4" {...common} /></>),
    implant: (<><path d="M16 8h16l-2 10H18z" {...common} /><path d="M20 18v4h8v-4M21 22l-1 3h8l-1-3M20 25l1 3h6l1-3M21 28l1 3h4l1-3M22 31l2 9 2-9" {...common} /></>),
    root: (<><path d={tooth} {...common} /><path d="M20 22c1 6 1 12 0 16M28 22c-1 6-1 12 0 16" {...common} strokeDasharray="1.5 2.5" /></>),
    align: (<><path d="M8 26c5-6 27-6 32 0" {...common} /><path d="M10 26v6M16 23.8v7M22 23v7.5M28 23v7.5M34 23.8v7M38 26v6M9 29h30" {...common} /></>),
    child: (<><path d={tooth} {...common} /><circle cx="19.5" cy="18" r="1" fill="currentColor" /><circle cx="28.5" cy="18" r="1" fill="currentColor" /><path d="M20 23c2 2 6 2 8 0" {...common} /></>),
    clean: (<><path d="M24 6c6 8 10 13 10 19a10 10 0 0 1-20 0c0-6 4-11 10-19z" {...common} /><path d="M19 27a5 5 0 0 0 5 5" {...common} /></>),
    veneer: (<><path d="M14 10h20c2 0 3 2 3 4l-3 22c0 2-2 3-4 3H18c-2 0-4-1-4-3l-3-22c0-2 1-4 3-4z" {...common} /><path d="M17 15h14" {...common} /></>),
    rehab: (<><path d="M6 20c6-6 30-6 36 0M6 28c6 6 30 6 36 0" {...common} /><path d="M12 18v-3M18 16v-3M24 15.5v-3M30 16v-3M36 18v-3M12 30v3M18 32v3M24 32.5v3M30 32v3M36 30v3" {...common} /></>),
    emergency: (<><circle cx="24" cy="24" r="17" {...common} /><path d="M24 15v18M15 24h18" {...common} /></>),
  };
  return (
    <svg viewBox="0 0 48 48" className={cn('size-10', className)} aria-hidden>
      {paths[icon]}
    </svg>
  );
}

/** Generative portrait card used until a professional photograph is supplied. */
export function DoctorPortrait({ name, color, className }: { name: string; color: string; className?: string }) {
  const id = name.replace(/\W/g, '');
  return (
    <svg viewBox="0 0 300 380" className={cn('h-full w-full', className)} role="img" aria-label={`Portrait placeholder for ${name}`}>
      <defs>
        <radialGradient id={`pg-${id}`} cx="30%" cy="20%" r="90%">
          <stop offset="0" stopColor={color} stopOpacity="0.55" />
          <stop offset="0.55" stopColor="#141c2b" />
          <stop offset="1" stopColor="#06090f" />
        </radialGradient>
        <linearGradient id={`pl-${id}`} x1="0" x2="1">
          <stop offset="0" stopColor="#ecdcb4" />
          <stop offset="1" stopColor="#b8935a" />
        </linearGradient>
      </defs>
      <rect width="300" height="380" fill={`url(#pg-${id})`} />
      {[70, 110, 150].map((r) => (
        <circle key={r} cx="150" cy="170" r={r} fill="none" stroke="#d4b87f" strokeOpacity={0.18 - r / 2000} strokeWidth="0.8" />
      ))}
      <path d="M90 380c4-62 30-92 60-92s56 30 60 92" fill="#0b111c" opacity=".55" />
      <circle cx="150" cy="200" r="46" fill="#0b111c" opacity=".55" />
      <text x="150" y="186" textAnchor="middle" fontFamily="Georgia, 'Cormorant Garamond', serif" fontSize="64" fill={`url(#pl-${id})`}>
        {initials(name)}
      </text>
    </svg>
  );
}

export interface SmileVariant {
  shade: string;
  gap: number;
  tilt: number;
}

/** Stylised smile used for illustrative before/after "shade journeys". */
export function SmileIllustration({ v, label }: { v: SmileVariant; label: string }) {
  const teeth = [-3, -2, -1, 0, 1, 2, 3];
  return (
    <svg viewBox="0 0 400 260" className="h-full w-full" role="img" aria-label={label}>
      <defs>
        <linearGradient id={`lip-${label}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#8e4a46" />
          <stop offset="1" stopColor="#6b302e" />
        </linearGradient>
        <linearGradient id={`th-${label}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.55" />
          <stop offset="0.4" stopColor={v.shade} />
          <stop offset="1" stopColor={v.shade} />
        </linearGradient>
      </defs>
      <rect width="400" height="260" fill="#2a1a1c" />
      <path d="M40 120c50-50 270-50 320 0-40 80-280 80-320 0z" fill="#3c1f22" />
      <g>
        {teeth.map((i) => {
          const w = i === 0 ? 0 : Math.abs(i) === 1 ? 46 : Math.abs(i) === 2 ? 38 : 32;
          if (!w) return null;
          // left teeth grow leftwards from the midline, right teeth rightwards
          const x = i < 0 ? 200 - v.gap / 2 - w + offsetFor(i) : 200 + v.gap / 2 + offsetFor(i);
          const rot = i === -1 ? -v.tilt : i === 2 ? v.tilt * 0.6 : 0;
          const h = Math.abs(i) === 1 ? 70 : Math.abs(i) === 2 ? 60 : 54;
          return (
            <rect
              key={i}
              x={x}
              y={96}
              width={w - 3}
              height={h}
              rx={10}
              fill={`url(#th-${label})`}
              stroke="#00000022"
              transform={`rotate(${rot} ${x + w / 2} 120)`}
            />
          );
        })}
      </g>
      <path d="M40 120c50-30 270-30 320 0-20-60-300-60-320 0z" fill={`url(#lip-${label})`} />
      <path d="M40 120c40 90 280 90 320 0-30 50-290 50-320 0z" fill={`url(#lip-${label})`} />
    </svg>
  );
}

function offsetFor(i: number) {
  // cumulative x offset so teeth sit edge to edge from the midline
  const widths: Record<number, number> = { 1: 46, 2: 38, 3: 32 };
  const a = Math.abs(i);
  let sum = 0;
  for (let k = 1; k < a; k++) sum += widths[k]!;
  return i < 0 ? -sum : sum;
}
