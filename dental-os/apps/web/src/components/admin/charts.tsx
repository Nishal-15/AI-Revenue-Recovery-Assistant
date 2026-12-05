'use client';

import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * Lightweight SVG charts for the admin dashboard (no chart library → small bundle).
 * Palette validated with the dataviz validator against the white card surface
 * (all-pairs: CVD ΔE ≥ 10.3, normal-vision ≥ 17.6, contrast ≥ 3:1).
 * Max three categorical series; marks follow the spec: ≤24px bars, 4px rounded
 * data-end, 2px surface gap between stacked segments, hairline solid grid.
 */
export const SERIES = ['#c08a3e', '#3a5f9e', '#16968a'] as const;
export const ORDINAL = ['#d0a15a', '#a87530', '#6f4c1c'] as const;
const GRID = '#ebe6dc';
const AXIS = '#d6cfc1';
const MUTED = '#8a8478';

function niceMax(v: number) {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow;
}

/** Bar path with a 4px rounded top (data-end) and a square baseline. */
function columnPath(x: number, y: number, w: number, h: number, r = 4) {
  if (h <= 0) return '';
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

interface Tip {
  x: number;
  y: number;
  title: string;
  rows: { color?: string; label: string; value: string }[];
}

function Tooltip({ tip }: { tip: Tip | null }) {
  if (!tip) return null;
  return (
    <div role="status" className="pointer-events-none absolute z-10 min-w-36 -translate-x-1/2 -translate-y-[calc(100%+10px)] rounded-xl bg-ink-900 px-3 py-2.5 text-xs text-porcelain-50 shadow-lift" style={{ left: tip.x, top: tip.y }}>
      <p className="mb-1.5 text-porcelain-200/70">{tip.title}</p>
      {tip.rows.map((r) => (
        <p key={r.label} className="flex items-center gap-2">
          {r.color && <span className="h-0.5 w-3 rounded-full" style={{ background: r.color }} aria-hidden />}
          <strong className="font-semibold">{r.value}</strong>
          <span className="text-porcelain-200/70">{r.label}</span>
        </p>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-500">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px]" style={{ background: i.color }} aria-hidden />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** Column chart — single series or stacked (≤ 3 series). */
export function ColumnChart<T extends Record<string, unknown>>({
  data,
  x,
  series,
  height = 220,
  format = (v) => v.toLocaleString('en-IN'),
  xLabel,
  title,
}: {
  data: T[];
  x: (d: T) => string;
  series: { key: keyof T & string; label: string; color: string }[];
  height?: number;
  format?: (v: number) => string;
  xLabel?: (d: T) => string;
  title: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const tableId = useId();
  const W = 640;
  const H = height;
  const pad = { l: 44, r: 8, t: 10, b: 26 };
  const totals = data.map((d) => series.reduce((s, ser) => s + Number(d[ser.key] ?? 0), 0));
  const max = niceMax(Math.max(...totals, 0));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  const band = innerW / Math.max(1, data.length);
  const barW = Math.min(24, band * 0.62);
  const y = (v: number) => pad.t + innerH - (v / max) * innerH;
  const labelEvery = Math.ceil(data.length / 8);

  const show = (i: number, clientX?: number) => {
    const d = data[i]!;
    const rect = wrap.current!.getBoundingClientRect();
    const scale = rect.width / W;
    const cx = clientX !== undefined ? clientX - rect.left : (pad.l + band * i + band / 2) * scale;
    setActive(i);
    setTip({
      x: Math.min(Math.max(cx, 70), rect.width - 70),
      y: y(totals[i]!) * scale,
      title: (xLabel ?? x)(d),
      rows: [...series].reverse().map((s) => ({ color: series.length > 1 ? s.color : undefined, label: s.label, value: format(Number(d[s.key] ?? 0)) })),
    });
  };

  return (
    <figure className="space-y-3">
      {series.length > 1 && <Legend items={series} />}
      <div ref={wrap} className="relative" onMouseLeave={() => (setTip(null), setActive(null))}>
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full overflow-visible" role="img" aria-label={`${title} chart`} aria-describedby={tableId}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} strokeWidth={1} />
              <text x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize="10" fill={MUTED} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {format(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const cx = pad.l + band * i + band / 2;
            let acc = 0;
            const visible = series.filter((s) => Number(d[s.key] ?? 0) > 0);
            return (
              <g
                key={i}
                tabIndex={0}
                role="button"
                aria-label={`${(xLabel ?? x)(d)}: ${series.map((s) => `${s.label} ${format(Number(d[s.key] ?? 0))}`).join(', ')}`}
                onMouseMove={(e) => show(i, e.clientX)}
                onFocus={() => show(i)}
                onBlur={() => (setTip(null), setActive(null))}
                className="outline-none"
              >
                <rect x={pad.l + band * i} y={pad.t} width={band} height={innerH} fill="transparent" />
                {visible.map((s, k) => {
                  const v = Number(d[s.key] ?? 0);
                  const top = k === visible.length - 1;
                  const yTop = y(acc + v);
                  const h = y(acc) - yTop - (k > 0 ? 2 : 0); // 2px surface gap between segments
                  acc += v;
                  return top ? (
                    <path key={s.key} d={columnPath(cx - barW / 2, yTop, barW, Math.max(0, h))} fill={s.color} opacity={active === null || active === i ? 1 : 0.55} />
                  ) : (
                    <rect key={s.key} x={cx - barW / 2} y={yTop} width={barW} height={Math.max(0, h)} fill={s.color} opacity={active === null || active === i ? 1 : 0.55} />
                  );
                })}
                {i % labelEvery === 0 && (
                  <text x={cx} y={H - 8} textAnchor="middle" fontSize="10" fill={MUTED}>
                    {x(d)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <Tooltip tip={tip} />
      </div>
      <details className="text-xs text-ink-500">
        <summary className="cursor-pointer select-none hover:text-ink-800">Table view</summary>
        <div className="mt-2 max-h-56 overflow-auto rounded-lg border border-ink-900/[0.07]">
          <table id={tableId} className="w-full text-left">
            <caption className="sr-only">{title}</caption>
            <thead className="bg-porcelain-100">
              <tr>
                <th className="px-3 py-1.5 font-medium">Period</th>
                {series.map((s) => (
                  <th key={s.key} className="px-3 py-1.5 text-right font-medium">{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody style={{ fontVariantNumeric: 'tabular-nums' }}>
              {data.map((d, i) => (
                <tr key={i} className="border-t border-ink-900/[0.05]">
                  <td className="px-3 py-1">{(xLabel ?? x)(d)}</td>
                  {series.map((s) => (
                    <td key={s.key} className="px-3 py-1 text-right">{format(Number(d[s.key] ?? 0))}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/** Horizontal bars with the value at the tip (utilisation, sources). */
export function BarList({ items, max, format = (v) => String(v), color = SERIES[0], caption }: { items: { label: string; value: number; sub?: string; color?: string }[]; max?: number; format?: (v: number) => string; color?: string; caption: string }) {
  const m = max ?? niceMax(Math.max(...items.map((i) => i.value), 0));
  return (
    <figure>
      <figcaption className="sr-only">{caption}</figcaption>
      <ul className="space-y-3.5">
        {items.map((i) => (
          <li key={i.label}>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate text-ink-700">
                {i.label}
                {i.sub && <span className="ml-2 text-xs text-ink-400">{i.sub}</span>}
              </span>
              <span className="shrink-0 font-semibold text-ink-900" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {format(i.value)}
              </span>
            </div>
            <div className="h-2 rounded-full bg-porcelain-200">
              <div className="h-2 rounded-full transition-[width] duration-700" style={{ width: `${Math.min(100, (i.value / m) * 100)}%`, background: i.color ?? color }} />
            </div>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** Ordinal funnel (requested → confirmed → attended). */
export function Funnel({ stages }: { stages: { label: string; value: number; rate?: number }[] }) {
  const top = Math.max(1, stages[0]?.value ?? 1);
  return (
    <ol className="space-y-3" aria-label="Booking funnel">
      {stages.map((s, i) => (
        <li key={s.label}>
          <div className="mb-1 flex justify-between text-sm">
            <span className="text-ink-700">{s.label}</span>
            <span className="text-ink-900">
              <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{s.value.toLocaleString('en-IN')}</strong>
              {s.rate !== undefined && <span className="ml-2 text-xs text-ink-400">{s.rate}%</span>}
            </span>
          </div>
          <div className="h-6 overflow-hidden rounded-md bg-porcelain-100">
            <div className="h-full rounded-r-md" style={{ width: `${(s.value / top) * 100}%`, background: ORDINAL[Math.min(i, ORDINAL.length - 1)] }} />
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Stat tile: label · value · delta (direction × whether up is good) · optional sparkline. */
export function StatTile({ label, value, delta, upIsGood = true, period = 'vs prior period', trend, hero }: { label: string; value: string; delta?: number | null; upIsGood?: boolean; period?: string; trend?: number[]; hero?: boolean }) {
  const dir = delta == null || delta === 0 ? 0 : delta > 0 ? 1 : -1;
  const good = dir === 0 ? null : (dir > 0) === upIsGood;
  const Icon = dir > 0 ? ArrowUpRight : dir < 0 ? ArrowDownRight : Minus;
  const points = useMemo(() => {
    if (!trend || trend.length < 2) return null;
    const max = Math.max(...trend);
    const min = Math.min(...trend);
    return trend.map((v, i) => `${(i / (trend.length - 1)) * 100},${28 - ((v - min) / Math.max(1, max - min)) * 24}`).join(' ');
  }, [trend]);
  return (
    <div className={cn('rounded-2xl border border-ink-900/[0.07] bg-white p-5 shadow-soft', hero && 'bg-ink-900 text-porcelain-50')}>
      <p className={cn('text-sm', hero ? 'text-porcelain-200/70' : 'text-ink-500')}>{label}</p>
      <p className={cn('mt-2 font-sans font-semibold tracking-tight', hero ? 'text-5xl' : 'text-3xl text-ink-900')}>{value}</p>
      {delta != null && (
        <p className={cn('mt-2 flex flex-wrap items-center gap-1 text-xs font-medium', good === null ? 'text-ink-400' : good ? (hero ? 'text-emerald-300' : 'text-[#006300]') : hero ? 'text-red-300' : 'text-danger')}>
          <Icon className="size-3.5" aria-hidden />
          {dir > 0 ? '+' : ''}
          {delta}% <span className={cn('font-normal', hero ? 'text-porcelain-200/50' : 'text-ink-400')}>{period}</span>
        </p>
      )}
      {points && (
        <svg viewBox="0 0 100 30" className="mt-3 h-8 w-full" aria-hidden preserveAspectRatio="none">
          <polyline points={points} fill="none" stroke={hero ? '#d4b87f' : MUTED} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
      )}
    </div>
  );
}
