import type { MetadataRoute } from 'next';
import { site } from '@/lib/site-config';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: `Dental OS · ${site.name}`,
    short_name: site.shortName,
    description: site.description,
    start_url: '/',
    display: 'standalone',
    background_color: '#06090f',
    theme_color: '#06090f',
    // The clinic's logo mark (PNG files that exist in this app).
    icons: [
      { src: '/icon.png', sizes: '64x64', type: 'image/png' },
      { src: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
      { src: '/brand/logo-mark.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  };
}
