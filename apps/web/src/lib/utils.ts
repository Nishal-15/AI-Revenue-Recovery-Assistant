import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const CLINIC_TZ = 'Asia/Kolkata';

export function inr(paise: number, decimals = false) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: decimals ? 2 : 0,
    minimumFractionDigits: decimals ? 2 : 0,
  }).format(paise / 100);
}

export function compactINR(paise: number) {
  const r = paise / 100;
  if (r >= 1e7) return `₹${(r / 1e7).toFixed(2)} Cr`;
  if (r >= 1e5) return `₹${(r / 1e5).toFixed(1)} L`;
  if (r >= 1e3) return `₹${(r / 1e3).toFixed(1)}k`;
  return `₹${Math.round(r)}`;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
export function fmt(date: Date | string, options: Intl.DateTimeFormatOptions) {
  const key = JSON.stringify(options);
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-IN', { timeZone: CLINIC_TZ, ...options });
    fmtCache.set(key, f);
  }
  return f.format(typeof date === 'string' ? new Date(date) : date);
}

export const fmtDate = (d: Date | string) => fmt(d, { day: 'numeric', month: 'short', year: 'numeric' });
export const fmtDateTime = (d: Date | string) => fmt(d, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const fmtTime = (d: Date | string) => fmt(d, { hour: 'numeric', minute: '2-digit' });

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter((p) => p && !/^dr\.?$/i.test(p))
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

export function titleCase(s: string) {
  return s.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
