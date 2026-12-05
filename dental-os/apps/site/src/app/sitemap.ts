import type { MetadataRoute } from 'next';
import { doctors } from '@/content/clinic';
import { articles } from '@/content/journal';
import { services } from '@/content/services';
import { site } from '@/lib/site-config';

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const page = (path: string, priority: number, changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'] = 'monthly') => ({
    url: `${site.url}${path}`,
    lastModified: now,
    changeFrequency,
    priority,
  });
  return [
    page('/', 1, 'weekly'),
    page('/book', 0.9, 'weekly'),
    page('/services', 0.9),
    ...services.map((s) => page(`/services/${s.slug}`, 0.8)),
    page('/doctors', 0.8),
    ...doctors.map((d) => page(`/doctors/${d.slug}`, 0.7)),
    page('/about', 0.6),
    page('/technology', 0.6),
    page('/smile-gallery', 0.6),
    page('/testimonials', 0.5),
    page('/virtual-consultation', 0.7),
    page('/emergency', 0.8),
    page('/contact', 0.7),
    page('/blog', 0.6, 'weekly'),
    ...articles.map((a) => ({ ...page(`/blog/${a.slug}`, 0.5), lastModified: new Date(a.date) })),
    page('/privacy-policy', 0.2, 'yearly'),
    page('/data-retention', 0.2, 'yearly'),
    page('/terms', 0.2, 'yearly'),
  ];
}
