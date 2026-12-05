/**
 * Clinic identity used across the website, the portal, SEO and schema markup.
 * Address and phone are the clinic's own. Still placeholders to confirm before launch:
 * email, opening hours, social links and the exact map coordinates.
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
  phone: '+91 81900 27273',
  phoneHref: 'tel:+918190027273',
  emergencyPhone: '+91 81900 27273',
  emergencyPhoneHref: 'tel:+918190027273',
  whatsapp: '918190027273',
  email: 'concierge@aesthetiq.example',
  address: {
    street: '475, Kilpauk Garden Road, Aspiran Garden Colony',
    locality: 'Kilpauk',
    city: 'Chennai',
    region: 'Tamil Nadu',
    postalCode: '600010',
    country: 'IN',
  },
  /** approximate (Kilpauk Garden Road) — confirm from the clinic's Google Maps pin */
  geo: { lat: 13.0839, lng: 80.2346 },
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

/** The clinic's live website — the "Clinic website" link on the sign-in screens. */
export const clinicWebsiteUrl = (process.env.NEXT_PUBLIC_CLINIC_WEBSITE_URL ?? 'https://aesthetiqfoundation.in/').trim();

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
