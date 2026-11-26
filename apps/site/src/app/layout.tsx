import type { Metadata, Viewport } from 'next';
import { Cormorant_Garamond, Manrope } from 'next/font/google';
import { site } from '@/lib/site-config';
import './globals.css';

// Self-hosted at build time by next/font: no runtime requests to Google, no layout shift.
const cormorant = Cormorant_Garamond({
  subsets: ['latin'], // includes ä (U+00E4)
  weight: ['500'],
  style: ['normal', 'italic'],
  variable: '--font-cormorant',
  display: 'swap',
});
const manrope = Manrope({ subsets: ['latin'], variable: '--font-manrope', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: { default: `${site.name} — Luxury dental clinic in Chennai`, template: `%s · ${site.name}` },
  description: site.description,
  applicationName: site.name,
  keywords: ['dentist Kilpauk', 'dentist Chennai', 'luxury dental clinic Chennai', 'smile design', 'dental implants Chennai', 'clear aligners', 'microscope root canal', 'teeth whitening'],
  formatDetection: { telephone: true, email: true, address: true },
  openGraph: { siteName: site.name, locale: site.locale, type: 'website' },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large' } },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fcfbf8' },
    { media: '(prefers-color-scheme: dark)', color: '#06090f' },
  ],
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" className={`${cormorant.variable} ${manrope.variable}`}>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-full focus:bg-ink-900 focus:px-5 focus:py-3 focus:text-white">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
