import { CATALOG_DOCTORS, type CatalogDoctor } from '@aesthetiq/shared';

// ─────────────────────────── Doctors ───────────────────────────
const DOCTOR_EXTRAS: Record<string, { focus: string[]; philosophy: string }> = {
  'dr-ananya-mehra': {
    focus: ['Digital smile design', 'Porcelain veneers', 'Full-mouth rehabilitation'],
    philosophy: 'The most beautiful smiles are the ones nobody notices were “done”.',
  },
  'dr-vikram-rao': {
    focus: ['Guided implant surgery', 'Bone grafting', 'Full-arch restorations'],
    philosophy: 'Precision in planning is what makes surgery feel simple for the patient.',
  },
  'dr-sana-kapoor': {
    focus: ['Clear aligners', 'Adult orthodontics', 'Bite correction'],
    philosophy: 'Straight teeth are a by-product; a healthy, stable bite is the goal.',
  },
  'dr-arjun-iyer': {
    focus: ['Microscope root canals', 'Re-treatments', 'Cracked teeth'],
    philosophy: 'Your own tooth, well cared for, is worth saving.',
  },
  'dr-meera-nair': {
    focus: ['Preventive care', 'Anxious children', 'Early orthodontic guidance'],
    philosophy: 'A child’s first visit should be the start of a lifelong friendship with their smile.',
  },
};

export type DoctorView = CatalogDoctor & { focus: string[]; philosophy: string; name: string };
export const doctors: DoctorView[] = CATALOG_DOCTORS.map((d) => ({ ...d, ...DOCTOR_EXTRAS[d.slug]!, name: `${d.title} ${d.displayName}` }));
export const getDoctor = (slug: string) => doctors.find((d) => d.slug === slug);

// ─────────────────────────── Technology ───────────────────────────
export const technology = [
  {
    name: 'CBCT 3D Imaging',
    summary: 'Cone-beam CT gives a three-dimensional view of bone, nerves and sinuses for safe implant planning and complex diagnosis — at a fraction of a medical CT dose.',
    benefit: 'Safer, more predictable surgery',
    icon: 'scan',
  },
  {
    name: 'Intraoral Scanning',
    summary: 'A slim wand captures a precise 3D model of your teeth in minutes. No impression trays, no gagging — and the model is used for smile design, aligners and crowns.',
    benefit: 'Comfortable, accurate records',
    icon: 'wand',
  },
  {
    name: 'Digital Smile Design',
    summary: 'Facial photographs, video and 3D scans combine to design your smile around your features, previewed on screen and tried in before treatment.',
    benefit: 'See the result first',
    icon: 'frame',
  },
  {
    name: 'Dental Operating Microscope',
    summary: 'Magnification up to 25× with coaxial lighting reveals hidden canals, micro-cracks and margins invisible to the naked eye.',
    benefit: 'Saves more natural teeth',
    icon: 'microscope',
  },
  {
    name: 'Guided Implant Surgery',
    summary: '3D-printed surgical guides transfer the digital plan to the mouth, often allowing smaller incisions and quicker recovery.',
    benefit: 'Minimally invasive precision',
    icon: 'target',
  },
  {
    name: 'Soft-tissue Laser',
    summary: 'Diode lasers reshape gums and treat soft tissue with little bleeding and faster healing.',
    benefit: 'Gentler gum procedures',
    icon: 'laser',
  },
  {
    name: 'Guided Biofilm Therapy',
    summary: 'Airflow and perioflow technology remove plaque and stains with warm water, air and fine powder — gentle on enamel, implants and gums.',
    benefit: 'The most comfortable cleaning',
    icon: 'droplet',
  },
  {
    name: 'Class B Sterilisation & Traceability',
    summary: 'Hospital-grade autoclaves with every instrument pouch tracked to the patient record, and single-use items wherever possible.',
    benefit: 'Uncompromising safety',
    icon: 'shield',
  },
] as const;

// ─────────────────────────── Stories (illustrative) ───────────────────────────
/**
 * ⚠ ILLUSTRATIVE PLACEHOLDERS. Publishing invented testimonials is misleading
 * and contrary to the Dental Council of India code. Replace with real stories
 * collected with written consent (PHOTO_MARKETING / testimonial consent), then
 * set `illustrative: false`.
 */
export const testimonials = [
  { name: 'R. S.', treatment: 'Digital smile design & veneers', quote: 'I was shown my new smile before anything was touched. The final result looks like me — just the version I always hoped for.', illustrative: true },
  { name: 'A. K.', treatment: 'Guided dental implant', quote: 'Everything was explained with 3D images. The surgery was calmer and quicker than I had imagined.', illustrative: true },
  { name: 'P. & M. D.', treatment: 'Children’s dentistry', quote: 'Our daughter actually asks when her next visit is. The team is endlessly patient.', illustrative: true },
  { name: 'V. N.', treatment: 'Microscope root canal', quote: 'One visit, no pain, and I watched the progress on screen. I didn’t know dentistry could feel like this.', illustrative: true },
  { name: 'S. M.', treatment: 'Clear aligners', quote: 'The simulation showed exactly where we were heading. Remote check-ins fitted around my travel schedule.', illustrative: true },
  { name: 'J. F.', treatment: 'Hygiene & whitening', quote: 'The warm-water cleaning was so gentle. My teeth have never felt this clean or looked this bright.', illustrative: true },
];

/** Shade journeys rendered as illustrations until consented clinical photographs are added. */
export const galleryCases = [
  { id: 'c1', title: 'Natural brightening', treatment: 'Professional whitening', before: { shade: '#d9c49a', gap: 0, tilt: 0 }, after: { shade: '#f6f1e6', gap: 0, tilt: 0 }, note: 'Two-session in-clinic protocol with take-home maintenance.', illustrative: true },
  { id: 'c2', title: 'Closing a midline gap', treatment: 'Composite bonding', before: { shade: '#e8dcc4', gap: 6, tilt: 0 }, after: { shade: '#efe6d5', gap: 0, tilt: 0 }, note: 'Additive bonding with no tooth preparation.', illustrative: true },
  { id: 'c3', title: 'Harmonised proportions', treatment: 'Smile design & veneers', before: { shade: '#d6c39e', gap: 2, tilt: 4 }, after: { shade: '#f4efe4', gap: 0, tilt: 0 }, note: 'Eight veneers following a digital mock-up.', illustrative: true },
  { id: 'c4', title: 'Alignment refinement', treatment: 'Clear aligners', before: { shade: '#ebe0ca', gap: 1, tilt: 7 }, after: { shade: '#ece2cf', gap: 0, tilt: 0 }, note: 'Fourteen months of aligner therapy.', illustrative: true },
];

// ─────────────────────────── FAQs ───────────────────────────
export const homeFaqs = [
  { q: 'How do I book an appointment?', a: 'Book online in under a minute — choose a treatment, a doctor and a time. Our concierge team confirms your request and you receive WhatsApp, SMS and email confirmations.' },
  { q: 'Do you offer payment plans?', a: 'Yes. We accept UPI, cards, net banking and cash, and offer EMI plans on eligible treatment plans, subject to approval.' },
  { q: 'Is my medical information secure?', a: 'Your records are encrypted in transit and at rest, accessed only by authorised clinicians, and every access is logged. Clinical records stay with the clinic — ask us any time for a copy.' },
  { q: 'Can I consult online first?', a: 'Yes — virtual consultations are available for second opinions, smile-design previews and follow-ups.' },
  { q: 'What if I have a dental emergency?', a: 'Call or WhatsApp us. We reserve chair time every day for emergencies.' },
];
