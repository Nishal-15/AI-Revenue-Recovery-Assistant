import type { MetadataRoute } from 'next';

/** Dental OS is a private application — keep every route out of search engines. */
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', disallow: '/' }] };
}
