import type { MetadataRoute } from 'next';
import { site } from '@/lib/site-config';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/admin', '/portal', '/api/', '/login', '/register', '/reset-password'] }],
    sitemap: `${site.url}/sitemap.xml`,
    host: site.url,
  };
}
