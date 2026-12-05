import type { Metadata } from 'next';
import { site } from './site-config';

export function pageMetadata(opts: { title: string; description: string; path: string; image?: string; noIndex?: boolean }): Metadata {
  const url = `${site.url}${opts.path}`;
  return {
    title: opts.title,
    description: opts.description,
    alternates: { canonical: url },
    openGraph: {
      type: 'website',
      url,
      title: `${opts.title} · ${site.name}`,
      description: opts.description,
      siteName: site.name,
      locale: site.locale,
      images: [{ url: opts.image ?? '/opengraph-image', width: 1200, height: 630, alt: site.name }],
    },
    twitter: { card: 'summary_large_image', title: opts.title, description: opts.description },
    robots: opts.noIndex ? { index: false, follow: false } : undefined,
  };
}

// ─────────────────────────── schema.org JSON-LD ───────────────────────────

const clinicId = `${site.url}/#dentist`;

export function dentistSchema() {
  return {
    '@context': 'https://schema.org',
    '@type': ['Dentist', 'MedicalClinic'],
    '@id': clinicId,
    name: site.name,
    legalName: site.legalName,
    description: site.description,
    url: site.url,
    telephone: site.phone,
    email: site.email,
    priceRange: site.priceRange,
    image: `${site.url}/opengraph-image`,
    logo: `${site.url}/brand/logo-mark.png`,
    address: {
      '@type': 'PostalAddress',
      streetAddress: site.address.street,
      addressLocality: `${site.address.locality}, ${site.address.city}`,
      addressRegion: site.address.region,
      postalCode: site.address.postalCode,
      addressCountry: site.address.country,
    },
    geo: { '@type': 'GeoCoordinates', latitude: site.geo.lat, longitude: site.geo.lng },
    hasMap: `https://www.google.com/maps/search/?api=1&query=${site.geo.lat},${site.geo.lng}`,
    openingHoursSpecification: site.openingHoursSpec.map((o) => ({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: o.days,
      opens: o.opens,
      closes: o.closes,
    })),
    medicalSpecialty: ['Dentistry', 'CosmeticDentistry', 'Orthodontic', 'Periodontic', 'Prosthodontic', 'PediatricDentistry'],
    availableService: { '@id': `${site.url}/services` },
    sameAs: Object.values(site.social),
    isAcceptingNewPatients: true,
  };
}

export function physicianSchema(d: { slug: string; name: string; specialization: string; qualifications: string[]; languages: string[]; bio: string }) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Physician',
    '@id': `${site.url}/doctors/${d.slug}#physician`,
    name: d.name,
    description: d.bio,
    medicalSpecialty: 'Dentistry',
    jobTitle: d.specialization,
    hasCredential: d.qualifications.map((q) => ({ '@type': 'EducationalOccupationalCredential', name: q })),
    knowsLanguage: d.languages,
    worksFor: { '@id': clinicId },
    url: `${site.url}/doctors/${d.slug}`,
  };
}

export function procedureSchema(s: { slug: string; name: string; description: string; howPerformed?: string; preparation?: string; followup?: string }) {
  return {
    '@context': 'https://schema.org',
    '@type': 'MedicalProcedure',
    '@id': `${site.url}/services/${s.slug}#procedure`,
    name: s.name,
    description: s.description,
    howPerformed: s.howPerformed,
    preparation: s.preparation,
    followup: s.followup,
    procedureType: 'https://schema.org/NoninvasiveProcedure',
    url: `${site.url}/services/${s.slug}`,
    provider: { '@id': clinicId },
  };
}

export function faqSchema(faqs: { q: string; a: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  };
}

export function breadcrumbSchema(items: { name: string; path: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: `${site.url}${it.path}` })),
  };
}

export function articleSchema(a: { slug: string; title: string; excerpt: string; date: string; author: string }) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: a.title,
    description: a.excerpt,
    datePublished: a.date,
    dateModified: a.date,
    author: { '@type': 'Person', name: a.author },
    publisher: { '@id': clinicId },
    mainEntityOfPage: `${site.url}/blog/${a.slug}`,
  };
}
