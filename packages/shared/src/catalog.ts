/**
 * Canonical clinic catalogue — the single source of truth for the database
 * seed, the marketing site and the offline demo.
 *
 * ⚠ PLACEHOLDER CONTENT: doctor names, registration numbers, prices and hours
 * are illustrative. Replace them with the clinic's verified details before launch.
 */
import type { WeeklyWindow } from './scheduling/slot-engine';

export type ServiceCategory =
  | 'CONSULTATION'
  | 'GENERAL'
  | 'COSMETIC'
  | 'ORTHODONTICS'
  | 'IMPLANTOLOGY'
  | 'ENDODONTICS'
  | 'PEDIATRIC'
  | 'PERIODONTICS'
  | 'PROSTHODONTICS'
  | 'ORAL_SURGERY'
  | 'EMERGENCY';

export interface CatalogService {
  slug: string;
  name: string;
  category: ServiceCategory;
  shortDescription: string;
  durationMinutes: number;
  bufferMinutes: number;
  basePricePaise: number;
  priceNote?: string;
  gstRate: number;
  isBookableOnline: boolean;
  sortOrder: number;
}

export interface CatalogDoctor {
  slug: string;
  title: string;
  displayName: string;
  firstName: string;
  lastName: string;
  email: string;
  specialization: string;
  qualifications: string[];
  registrationNumber: string;
  yearsOfExperience: number;
  languages: string[];
  bio: string;
  colorHex: string;
  services: string[];
  /** Mon–Sat consulting windows in clinic-local minutes; lunch is a BREAK window. */
  schedule: { days: number[]; start: number; end: number; lunch?: [number, number] }[];
}

const rupees = (r: number) => r * 100;

export const CATALOG_SERVICES: CatalogService[] = [
  {
    slug: 'consultation',
    name: 'Comprehensive Consultation',
    category: 'CONSULTATION',
    shortDescription: 'An unhurried 45-minute assessment with 3D imaging, intraoral scan and a written plan.',
    durationMinutes: 45,
    bufferMinutes: 15,
    basePricePaise: rupees(1500),
    gstRate: 0,
    isBookableOnline: true,
    sortOrder: 1,
  },
  {
    slug: 'smile-design',
    name: 'Digital Smile Design',
    category: 'COSMETIC',
    shortDescription: 'Preview your new smile on screen and in a try-in mock-up before any treatment begins.',
    durationMinutes: 90,
    bufferMinutes: 15,
    basePricePaise: rupees(15000),
    priceNote: 'Design session; veneers or bonding quoted separately',
    gstRate: 18,
    isBookableOnline: true,
    sortOrder: 2,
  },
  {
    slug: 'teeth-whitening',
    name: 'Professional Teeth Whitening',
    category: 'COSMETIC',
    shortDescription: 'Clinically supervised whitening with enamel-safe gels and desensitising aftercare.',
    durationMinutes: 75,
    bufferMinutes: 15,
    basePricePaise: rupees(18000),
    gstRate: 18,
    isBookableOnline: true,
    sortOrder: 3,
  },
  {
    slug: 'dental-implants',
    name: 'Dental Implants',
    category: 'IMPLANTOLOGY',
    shortDescription: 'Guided, CBCT-planned implants that look, feel and function like natural teeth.',
    durationMinutes: 60,
    bufferMinutes: 20,
    basePricePaise: rupees(45000),
    priceNote: 'Per implant, crown included; assessment visit booked online',
    gstRate: 0,
    isBookableOnline: true,
    sortOrder: 4,
  },
  {
    slug: 'root-canal',
    name: 'Microscope Root Canal Treatment',
    category: 'ENDODONTICS',
    shortDescription: 'Precise, comfortable root canal therapy under the dental operating microscope.',
    durationMinutes: 90,
    bufferMinutes: 20,
    basePricePaise: rupees(9500),
    priceNote: 'Per tooth; crown quoted separately',
    gstRate: 0,
    isBookableOnline: true,
    sortOrder: 5,
  },
  {
    slug: 'braces-aligners',
    name: 'Braces & Clear Aligners',
    category: 'ORTHODONTICS',
    shortDescription: 'Discreet aligners and modern braces, planned digitally from your first scan.',
    durationMinutes: 60,
    bufferMinutes: 15,
    basePricePaise: rupees(55000),
    priceNote: 'Full treatment from; orthodontic assessment booked online',
    gstRate: 0,
    isBookableOnline: true,
    sortOrder: 6,
  },
  {
    slug: 'pediatric-dentistry',
    name: 'Children’s Dentistry',
    category: 'PEDIATRIC',
    shortDescription: 'Gentle, playful care that builds confident, cavity-free smiles for life.',
    durationMinutes: 45,
    bufferMinutes: 15,
    basePricePaise: rupees(1200),
    gstRate: 0,
    isBookableOnline: true,
    sortOrder: 7,
  },
  {
    slug: 'hygiene',
    name: 'Hygiene & Airflow Cleaning',
    category: 'GENERAL',
    shortDescription: 'Guided biofilm therapy that lifts stains and plaque gently — no scraping.',
    durationMinutes: 60,
    bufferMinutes: 15,
    basePricePaise: rupees(3500),
    gstRate: 0,
    isBookableOnline: true,
    sortOrder: 8,
  },
  {
    slug: 'veneers',
    name: 'Porcelain Veneers',
    category: 'COSMETIC',
    shortDescription: 'Hand-layered ceramic veneers crafted to your smile design.',
    durationMinutes: 120,
    bufferMinutes: 20,
    basePricePaise: rupees(22000),
    priceNote: 'Per tooth; follows a smile-design session',
    gstRate: 18,
    isBookableOnline: false,
    sortOrder: 9,
  },
  {
    slug: 'full-mouth-rehabilitation',
    name: 'Full Mouth Rehabilitation',
    category: 'PROSTHODONTICS',
    shortDescription: 'Comprehensive restoration of function, bite and aesthetics, planned in phases.',
    durationMinutes: 90,
    bufferMinutes: 20,
    basePricePaise: rupees(250000),
    priceNote: 'Personalised plan after consultation',
    gstRate: 0,
    isBookableOnline: false,
    sortOrder: 10,
  },
  {
    slug: 'emergency',
    name: 'Emergency Dental Care',
    category: 'EMERGENCY',
    shortDescription: 'Same-day relief for pain, swelling, broken teeth and dental trauma.',
    durationMinutes: 30,
    bufferMinutes: 15,
    basePricePaise: rupees(2000),
    gstRate: 0,
    isBookableOnline: false,
    sortOrder: 11,
  },
];

const MON_SAT = [1, 2, 3, 4, 5, 6];
const h = (hours: number, minutes = 0) => hours * 60 + minutes;

export const CATALOG_DOCTORS: CatalogDoctor[] = [
  {
    slug: 'dr-ananya-mehra',
    title: 'Dr.',
    displayName: 'Ananya Mehra',
    firstName: 'Ananya',
    lastName: 'Mehra',
    email: 'ananya.mehra@aesthetiq.example',
    specialization: 'Prosthodontist & Smile Design Lead',
    qualifications: ['BDS', 'MDS (Prosthodontics)', 'Fellowship in Aesthetic Dentistry'],
    registrationNumber: 'PLACEHOLDER-A-0001',
    yearsOfExperience: 16,
    languages: ['English', 'Hindi', 'Marathi'],
    bio: 'Dr. Mehra leads the clinic’s smile-design studio, combining digital planning with hand-finished ceramics. Her work focuses on natural, proportionate results that suit each face.',
    colorHex: '#B8935A',
    services: ['consultation', 'smile-design', 'teeth-whitening', 'veneers', 'full-mouth-rehabilitation', 'emergency'],
    schedule: [{ days: MON_SAT, start: h(10), end: h(18), lunch: [h(13, 30), h(14, 30)] }],
  },
  {
    slug: 'dr-vikram-rao',
    title: 'Dr.',
    displayName: 'Vikram Rao',
    firstName: 'Vikram',
    lastName: 'Rao',
    email: 'vikram.rao@aesthetiq.example',
    specialization: 'Implantologist & Oral Surgeon',
    qualifications: ['BDS', 'MDS (Oral & Maxillofacial Surgery)', 'Diploma in Implantology'],
    registrationNumber: 'PLACEHOLDER-A-0002',
    yearsOfExperience: 18,
    languages: ['English', 'Hindi', 'Kannada', 'Telugu'],
    bio: 'Dr. Rao plans every implant in 3D from CBCT data and places it with surgical guides for precision, comfort and faster healing.',
    colorHex: '#5E7C8A',
    services: ['consultation', 'dental-implants', 'full-mouth-rehabilitation', 'emergency'],
    schedule: [{ days: [1, 2, 3, 4, 5], start: h(11), end: h(19), lunch: [h(14), h(15)] }],
  },
  {
    slug: 'dr-sana-kapoor',
    title: 'Dr.',
    displayName: 'Sana Kapoor',
    firstName: 'Sana',
    lastName: 'Kapoor',
    email: 'sana.kapoor@aesthetiq.example',
    specialization: 'Orthodontist',
    qualifications: ['BDS', 'MDS (Orthodontics & Dentofacial Orthopaedics)'],
    registrationNumber: 'PLACEHOLDER-A-0003',
    yearsOfExperience: 11,
    languages: ['English', 'Hindi', 'Urdu'],
    bio: 'Dr. Kapoor straightens smiles for teens and adults with clear aligners and low-profile braces, planned digitally from the very first scan.',
    colorHex: '#8A6F9E',
    services: ['consultation', 'braces-aligners'],
    schedule: [{ days: [2, 3, 4, 5, 6], start: h(10), end: h(18), lunch: [h(13), h(14)] }],
  },
  {
    slug: 'dr-arjun-iyer',
    title: 'Dr.',
    displayName: 'Arjun Iyer',
    firstName: 'Arjun',
    lastName: 'Iyer',
    email: 'arjun.iyer@aesthetiq.example',
    specialization: 'Endodontist (Microscope Dentistry)',
    qualifications: ['BDS', 'MDS (Conservative Dentistry & Endodontics)'],
    registrationNumber: 'PLACEHOLDER-A-0004',
    yearsOfExperience: 12,
    languages: ['English', 'Tamil', 'Hindi'],
    bio: 'Dr. Iyer saves natural teeth with microscope-guided root canal therapy, often in a single comfortable visit.',
    colorHex: '#6B8F71',
    services: ['consultation', 'root-canal', 'hygiene', 'emergency'],
    schedule: [{ days: MON_SAT, start: h(9, 30), end: h(17, 30), lunch: [h(13), h(14)] }],
  },
  {
    slug: 'dr-meera-nair',
    title: 'Dr.',
    displayName: 'Meera Nair',
    firstName: 'Meera',
    lastName: 'Nair',
    email: 'meera.nair@aesthetiq.example',
    specialization: 'Paediatric Dentist',
    qualifications: ['BDS', 'MDS (Paedodontics & Preventive Dentistry)'],
    registrationNumber: 'PLACEHOLDER-A-0005',
    yearsOfExperience: 9,
    languages: ['English', 'Malayalam', 'Hindi'],
    bio: 'Dr. Nair makes dental visits something children look forward to — gentle, playful and focused on prevention.',
    colorHex: '#C07A6B',
    services: ['consultation', 'pediatric-dentistry', 'hygiene'],
    schedule: [{ days: [1, 3, 5, 6], start: h(10), end: h(17), lunch: [h(13), h(14)] }],
  },
];

/** Clinic opening hours: Mon–Sat 09:00–20:00. */
export const CLINIC_OPENING_HOURS: WeeklyWindow[] = MON_SAT.map((dayOfWeek) => ({ dayOfWeek, startMinute: h(9), endMinute: h(20) }));

export function doctorWindows(doc: CatalogDoctor): { work: WeeklyWindow[]; breaks: WeeklyWindow[] } {
  const work: WeeklyWindow[] = [];
  const breaks: WeeklyWindow[] = [];
  for (const block of doc.schedule) {
    for (const dayOfWeek of block.days) {
      work.push({ dayOfWeek, startMinute: block.start, endMinute: block.end });
      if (block.lunch) breaks.push({ dayOfWeek, startMinute: block.lunch[0], endMinute: block.lunch[1], label: 'Lunch' });
    }
  }
  return { work, breaks };
}
