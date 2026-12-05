import type { NextConfig } from 'next';
import path from 'node:path';

// Monorepo root (scripts run from apps/web) — used for file tracing in the standalone build.
const MONOREPO_ROOT = path.resolve(process.cwd(), '../..');

const API_ORIGIN = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
const isDev = process.env.NODE_ENV !== 'production';
/**
 * Production: the browser calls the API directly at NEXT_PUBLIC_API_URL (e.g. https://api.yourdomain.com).
 * Development: requests to /api/v1 are proxied to the local API.
 */
const PUBLIC_API = (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/$/, '');

/**
 * Content-Security-Policy.
 * Static marketing pages are pre-rendered for speed, so inline bootstrap
 * scripts can't carry per-request nonces; script-src therefore allows
 * 'unsafe-inline' but nothing third-party except Razorpay Checkout.
 * See docs/09-security.md for the nonce-based alternative.
 */
const csp = [
  "default-src 'self'",
  // Google Identity Services ("Sign in with Google"): only its /gsi/ paths.
  `script-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/client${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  // S3 presigned POST uploads go directly from the browser to the bucket.
  // Supabase: the Revenue Recovery module reads its own tables there (Row Level Security).
  // Sentry: browser error reports (only when NEXT_PUBLIC_SENTRY_DSN is set).
  `connect-src 'self'${PUBLIC_API ? ` ${PUBLIC_API}` : ''} https://*.supabase.co https://*.ingest.sentry.io https://*.ingest.us.sentry.io https://*.ingest.de.sentry.io https://accounts.google.com/gsi/${isDev ? ' ws: http://localhost:4000' : ''}`,
  "frame-src 'self' blob: https://accounts.google.com/gsi/",
  "worker-src 'self' blob:",
  "media-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isDev ? [] : ['upgrade-insecure-requests']),
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Microphone: only the portal's own pages (the staff Voice agent test page); never embedded sites.
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=(), payment=(self "https://checkout.razorpay.com")' },
  // same-origin-allow-popups: Google's sign-in popup can report back; other sites still can't reach this window.
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
];

const config: NextConfig = {
  // Docker images use the standalone server; Vercel builds its own output.
  output: process.env.VERCEL ? undefined : 'standalone',
  // Lets verification builds use a separate folder without disturbing a running dev server.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  outputFileTracingRoot: MONOREPO_ROOT,
  turbopack: { root: MONOREPO_ROOT },
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@aesthetiq/shared'],
  images: { formats: ['image/avif', 'image/webp'] },
  experimental: { optimizePackageImports: ['lucide-react', 'framer-motion'] },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // Authenticated areas must never be cached by browsers or the CDN.
      { source: '/(admin|portal)/:path*', headers: [{ key: 'Cache-Control', value: 'private, no-store' }, { key: 'X-Robots-Tag', value: 'noindex, nofollow' }] },
    ];
  },
  // In production Nginx routes /api/v1 to the API; this rewrite serves local dev.
  async rewrites() {
    return process.env.NEXT_PUBLIC_DEMO_MODE === 'true' || PUBLIC_API ? [] : [{ source: '/api/v1/:path*', destination: `${API_ORIGIN}/api/v1/:path*` }];
  },
};

export default config;
