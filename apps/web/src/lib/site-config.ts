/**
 * Clinic identity used across the site, SEO and schema markup.
 * ⚠ PLACEHOLDERS — replace address, phone numbers, geo-coordinates and
 * registration details with the clinic's verified information before launch.
 */
export const site = {
  name: 'äesthetiq foundation',
  shortName: 'äesthetiq',
  legalName: 'äesthetiq foundation Dental Clinic',
  tagline: 'The art and science of an exceptional smile',
  description:
    'A luxury dental clinic for smile design, implants, aligners, microscope root canals and family dentistry — planned digitally, delivered with unhurried care.',
  url: process.env.NEXT_PUBLIC_SITE_URL ?? 'https://aesthetiq.example',
  locale: 'en_IN',
  phone: '+91 22 4000 0000',
  phoneHref: 'tel:+912240000000',
  emergencyPhone: '+91 98200 00000',
  emergencyPhoneHref: 'tel:+919820000000',
  whatsapp: '919820000000',
  email: 'concierge@aesthetiq.example',
  address: {
    street: 'Level 3, The Atelier, 14 Waterfield Road',
    locality: 'Bandra West',
    city: 'Mumbai',
    region: 'Maharashtra',
    postalCode: '400050',
    country: 'IN',
  },
  geo: { lat: 19.0596, lng: 72.8295 },
  hours: [
    { days: 'Monday – Saturday', time: '9:00 AM – 8:00 PM' },
    { days: 'Sunday', time: 'Closed · emergency line open' },
  ],
  openingHoursSpec: [{ days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], opens: '09:00', closes: '20:00' }],
  social: {
    instagram: 'https://instagram.com/aesthetiq.foundation',
    linkedin: 'https://linkedin.com/company/aesthetiq-foundation',
    youtube: 'https://youtube.com/@aesthetiqfoundation',
  },
  priceRange: '₹₹₹',
} as const;

export const whatsappLink = (text = 'Hello äesthetiq, I would like to know more about') =>
  `https://wa.me/${site.whatsapp}?text=${encodeURIComponent(text)}`;

export const mapsQuery = encodeURIComponent(`${site.address.street}, ${site.address.locality}, ${site.address.city} ${site.address.postalCode}`);

/** The public marketing website (separate app, apps/site). Legal pages live there. */
export const websiteUrl = (process.env.NEXT_PUBLIC_WEBSITE_URL ?? 'http://localhost:3001').replace(/\/$/, '');
/** The Dental OS portal (apps/web). */
export const portalUrl = (process.env.NEXT_PUBLIC_PORTAL_URL ?? 'http://localhost:3000').replace(/\/$/, '');

export const isDemo = process.env.NEXT_PUBLIC_DEMO_MODE === 'true';

export const nav = [
  { href: '/about', label: 'About' },
  { href: '/services', label: 'Treatments' },
  { href: '/doctors', label: 'Doctors' },
  { href: '/smile-gallery', label: 'Smile Gallery' },
  { href: '/technology', label: 'Technology' },
  { href: '/testimonials', label: 'Stories' },
  { href: '/blog', label: 'Journal' },
  { href: '/contact', label: 'Contact' },
] as const;
