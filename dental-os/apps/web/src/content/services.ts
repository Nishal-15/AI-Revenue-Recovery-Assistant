import { CATALOG_SERVICES, type CatalogService } from '@aesthetiq/shared';

export interface ServiceContent {
  headline: string;
  intro: string;
  benefits: { title: string; text: string }[];
  steps: { title: string; text: string }[];
  idealFor: string[];
  facts: { label: string; value: string }[];
  faqs: { q: string; a: string }[];
  icon: 'consult' | 'smile' | 'sparkle' | 'implant' | 'root' | 'align' | 'child' | 'clean' | 'veneer' | 'rehab' | 'emergency';
}

const CONTENT: Record<string, ServiceContent> = {
  consultation: {
    icon: 'consult',
    headline: 'Begin with a conversation, not a chair.',
    intro:
      'Your first visit is an unhurried, 45-minute assessment in a private suite. We listen first, then examine with digital tools so you can see exactly what we see — and leave with a clear, written plan and transparent costs.',
    benefits: [
      { title: 'See what we see', text: 'Intraoral scans and photographs are shown on screen and explained in plain language.' },
      { title: 'Low-dose imaging', text: 'Digital radiographs and, only when clinically needed, CBCT 3D imaging.' },
      { title: 'A written plan', text: 'Options, phases, timelines and fees in writing — no pressure to decide on the day.' },
    ],
    steps: [
      { title: 'Welcome & history', text: 'Medical history, concerns and goals, in a quiet consultation lounge.' },
      { title: 'Digital examination', text: 'Teeth, gums, bite and jaw joints, with a 3D intraoral scan.' },
      { title: 'Your options', text: 'We walk through each option with its benefits, limits and cost.' },
    ],
    idealFor: ['New patients', 'Second opinions', 'Anyone planning cosmetic or restorative work'],
    facts: [
      { label: 'Duration', value: '45 minutes' },
      { label: 'Includes', value: 'Scan, photos, written plan' },
      { label: 'Fee', value: 'Adjusted against treatment' },
    ],
    faqs: [
      { q: 'Do I need X-rays at my first visit?', a: 'Only if clinically indicated. If you have recent radiographs, bring them and we may not need to repeat them.' },
      { q: 'Can I have a consultation online first?', a: 'Yes — a virtual consultation is ideal for second opinions and smile-design previews. Book it from the Virtual Consultation page.' },
    ],
  },
  'smile-design': {
    icon: 'smile',
    headline: 'See your new smile before it exists.',
    intro:
      'Digital Smile Design combines facial photography, video and 3D scanning to plan tooth shape, length and proportion around your features. You preview the result on screen and then wear a reversible try-in mock-up before any treatment begins.',
    benefits: [
      { title: 'Designed for your face', text: 'Proportions are planned around your lips, smile line and facial midline.' },
      { title: 'Try before you commit', text: 'A temporary mock-up lets you live with the design and refine it.' },
      { title: 'Minimal intervention', text: 'Planning first often means less tooth preparation later.' },
    ],
    steps: [
      { title: 'Records', text: 'Photographs, short video and an intraoral scan (about 30 minutes).' },
      { title: 'Design', text: 'Your dentist and ceramist design the smile digitally.' },
      { title: 'Preview & try-in', text: 'Review on screen, then try the mock-up in your mouth.' },
      { title: 'Plan', text: 'Choose the path — whitening, bonding, aligners, veneers or a combination.' },
    ],
    idealFor: ['Uneven, chipped or worn teeth', 'Gaps or proportion concerns', 'Anyone considering veneers'],
    facts: [
      { label: 'Session', value: '90 minutes' },
      { label: 'Preview', value: 'Within 7–10 days' },
      { label: 'Reversible', value: 'Mock-up is non-invasive' },
    ],
    faqs: [
      { q: 'Does smile design mean I need veneers?', a: 'No. Many designs are achieved with whitening, bonding or aligners. The design guides the least invasive route.' },
      { q: 'Is the fee adjusted if I go ahead?', a: 'Your treatment plan will show how the design session is accounted for in the overall fee.' },
    ],
  },
  'teeth-whitening': {
    icon: 'sparkle',
    headline: 'Brighter, naturally — and safely.',
    intro:
      'Professional whitening uses clinically supervised gels with careful gum protection and desensitising aftercare. We assess your enamel and existing restorations first, so results are predictable and comfortable.',
    benefits: [
      { title: 'Enamel-safe protocol', text: 'Concentrations and timings chosen for your enamel and sensitivity.' },
      { title: 'Natural shade', text: 'We aim for a bright shade that still suits your skin tone and age.' },
      { title: 'Longer-lasting', text: 'Custom take-home trays let you maintain the result.' },
    ],
    steps: [
      { title: 'Shade & health check', text: 'Record your starting shade and check for decay or sensitivity.' },
      { title: 'In-clinic session', text: 'Gums protected, whitening applied in timed cycles.' },
      { title: 'Aftercare', text: 'Desensitising treatment and a maintenance plan.' },
    ],
    idealFor: ['Food and drink staining', 'Age-related yellowing', 'Before a wedding or event'],
    facts: [
      { label: 'Session', value: '75 minutes' },
      { label: 'Typical change', value: 'Several shades lighter' },
      { label: 'Sensitivity', value: 'Usually mild, short-lived' },
    ],
    faqs: [
      { q: 'Will whitening change my crowns or fillings?', a: 'No — restorations don’t whiten. We plan around them, and may suggest replacing visible ones afterwards.' },
      { q: 'How long does it last?', a: 'It varies with diet and habits; occasional top-ups with your custom trays keep it fresh.' },
    ],
  },
  'dental-implants': {
    icon: 'implant',
    headline: 'Replace what’s missing — with precision.',
    intro:
      'Every implant is planned in three dimensions from a CBCT scan and placed with a surgical guide. Guided surgery means smaller incisions, more predictable positioning and, typically, a more comfortable recovery.',
    benefits: [
      { title: '3D-planned', text: 'Bone volume, nerves and sinuses mapped before surgery.' },
      { title: 'Guided placement', text: 'A custom guide transfers the plan precisely to your mouth.' },
      { title: 'Natural result', text: 'Custom ceramic crowns matched to neighbouring teeth.' },
    ],
    steps: [
      { title: 'Assessment & CBCT', text: 'Health, bone and bite assessment with 3D imaging.' },
      { title: 'Digital plan', text: 'Implant position planned around the final tooth.' },
      { title: 'Guided surgery', text: 'Usually under local anaesthesia; sedation available.' },
      { title: 'Healing & crown', text: 'Integration over 8–16 weeks, then your final crown.' },
    ],
    idealFor: ['Single or multiple missing teeth', 'Loose dentures', 'Failing bridges'],
    facts: [
      { label: 'Assessment', value: '60 minutes' },
      { label: 'Healing', value: '8–16 weeks typical' },
      { label: 'Finance', value: 'No-cost EMI available*' },
    ],
    faqs: [
      { q: 'Am I too old for implants?', a: 'Age alone is rarely a barrier. General health, bone and gum health matter more — the assessment tells us.' },
      { q: 'Does it hurt?', a: 'The procedure is done under anaesthesia. Most patients describe mild soreness for a few days, managed with simple pain relief.' },
    ],
  },
  'root-canal': {
    icon: 'root',
    headline: 'Save the tooth. Calmly, precisely.',
    intro:
      'Root canal treatment under the dental operating microscope lets us see and clean the tooth’s internal anatomy in fine detail. Modern anaesthesia and rotary instruments make it comparable to having a filling — often completed in one visit.',
    benefits: [
      { title: 'Microscope precision', text: 'Up to 25× magnification for hidden and curved canals.' },
      { title: 'Comfort first', text: 'Profound anaesthesia and a calm, unhurried appointment.' },
      { title: 'Keep your tooth', text: 'A natural tooth, well restored, is worth preserving.' },
    ],
    steps: [
      { title: 'Diagnosis', text: 'Clinical tests and imaging to confirm the cause of pain.' },
      { title: 'Cleaning & shaping', text: 'Canals cleaned and disinfected under the microscope.' },
      { title: 'Sealing & restoring', text: 'Canals sealed; a crown is often advised to protect the tooth.' },
    ],
    idealFor: ['Lingering pain to hot or cold', 'Deep decay or cracks', 'Infection or swelling'],
    facts: [
      { label: 'Visit', value: '60–90 minutes' },
      { label: 'Visits', value: 'Often one, sometimes two' },
      { label: 'Afterwards', value: 'Back to routine same day' },
    ],
    faqs: [
      { q: 'Is a root canal painful?', a: 'The treatment relieves pain rather than causing it. With good anaesthesia most patients feel pressure but not pain.' },
      { q: 'Do I always need a crown?', a: 'Back teeth usually benefit from a crown to prevent fracture; your dentist will advise for your tooth.' },
    ],
  },
  'braces-aligners': {
    icon: 'align',
    headline: 'Straighter teeth, discreetly.',
    intro:
      'From nearly invisible clear aligners to modern, low-profile braces, your orthodontic plan starts with a 3D scan and a digital simulation of how your teeth will move.',
    benefits: [
      { title: 'Digital simulation', text: 'See the planned movement before you start.' },
      { title: 'Discreet options', text: 'Clear aligners or tooth-coloured brackets.' },
      { title: 'Fewer visits', text: 'Remote progress checks between appointments where suitable.' },
    ],
    steps: [
      { title: 'Orthodontic assessment', text: 'Scan, photos and radiographs.' },
      { title: 'Simulation', text: 'Review your digital treatment plan.' },
      { title: 'Treatment', text: 'Aligners every 1–2 weeks or periodic brace adjustments.' },
      { title: 'Retention', text: 'Retainers keep your new smile stable.' },
    ],
    idealFor: ['Crowding or spacing', 'Bite problems', 'Teens and adults'],
    facts: [
      { label: 'Assessment', value: '60 minutes' },
      { label: 'Treatment', value: '6–24 months typical' },
      { label: 'Finance', value: 'Monthly plans available*' },
    ],
    faqs: [
      { q: 'Aligners or braces — which is better?', a: 'Both work well for many cases. Your orthodontist will recommend what suits your bite, lifestyle and goals.' },
      { q: 'How many hours a day must aligners be worn?', a: 'Typically 20–22 hours a day, removed only to eat and clean your teeth.' },
    ],
  },
  'pediatric-dentistry': {
    icon: 'child',
    headline: 'Happy first visits, healthy for life.',
    intro:
      'Children’s dentistry focused on prevention, comfort and trust — with a gentle tell-show-do approach, child-friendly language and parents welcome in the room.',
    benefits: [
      { title: 'Prevention first', text: 'Fluoride varnish, fissure sealants and diet advice.' },
      { title: 'Gentle approach', text: 'Paced, playful visits that build confidence.' },
      { title: 'Growth monitoring', text: 'Early detection of bite and alignment issues.' },
    ],
    steps: [
      { title: 'Meet & play', text: 'Time to explore the room and meet the team.' },
      { title: 'Check-up', text: 'A gentle examination and cleaning.' },
      { title: 'Home routine', text: 'Personalised brushing and diet guidance for parents.' },
    ],
    idealFor: ['First dental visit (by age 1)', 'Anxious children', 'Cavity prevention'],
    facts: [
      { label: 'Visit', value: '45 minutes' },
      { label: 'Recall', value: 'Every 6 months' },
      { label: 'Parents', value: 'Always welcome' },
    ],
    faqs: [
      { q: 'When should my child first see a dentist?', a: 'By their first birthday or within six months of the first tooth appearing.' },
      { q: 'Are baby teeth worth treating?', a: 'Yes — they hold space for adult teeth and affect eating, speech and comfort.' },
    ],
  },
  hygiene: {
    icon: 'clean',
    headline: 'The cleanest your teeth have ever felt.',
    intro:
      'Guided biofilm therapy uses warm water, air and a fine powder to lift plaque and staining gently, followed by targeted ultrasonic cleaning only where needed.',
    benefits: [
      { title: 'Gentle', text: 'Minimal scraping and warm water for sensitive teeth.' },
      { title: 'Thorough', text: 'Disclosing dye shows exactly where plaque is hiding.' },
      { title: 'Preventive', text: 'Gum health checks and a home-care plan.' },
    ],
    steps: [
      { title: 'Assess', text: 'Gum measurements and disclosing of plaque.' },
      { title: 'Airflow', text: 'Biofilm and stains removed gently.' },
      { title: 'Polish & protect', text: 'Fluoride and personalised home-care advice.' },
    ],
    idealFor: ['Routine maintenance', 'Stains from tea, coffee or smoking', 'Implant and aligner patients'],
    facts: [
      { label: 'Visit', value: '60 minutes' },
      { label: 'Recall', value: 'Every 4–6 months' },
      { label: 'Comfort', value: 'Warm-water technique' },
    ],
    faqs: [{ q: 'Is it suitable for implants and veneers?', a: 'Yes — the technique is gentle on restorations and implant surfaces.' }],
  },
  veneers: {
    icon: 'veneer',
    headline: 'Hand-crafted ceramics, designed for you.',
    intro:
      'Porcelain veneers are thin ceramic shells bonded to the front of teeth to change shape, shade and proportion. Each is layered by hand to your approved smile design.',
    benefits: [
      { title: 'Design-led', text: 'Made to the smile you previewed and approved.' },
      { title: 'Conservative', text: 'Minimal preparation guided by your mock-up.' },
      { title: 'Lasting', text: 'Stain-resistant ceramic with proper care.' },
    ],
    steps: [
      { title: 'Smile design', text: 'Design and try-in first.' },
      { title: 'Preparation', text: 'Gentle preparation and provisional veneers.' },
      { title: 'Bonding', text: 'Final veneers bonded and refined.' },
    ],
    idealFor: ['Chipped, worn or discoloured teeth', 'Shape or proportion concerns'],
    facts: [
      { label: 'Visits', value: 'Usually 2–3' },
      { label: 'Timeline', value: '2–3 weeks' },
      { label: 'Before booking', value: 'Smile design session' },
    ],
    faqs: [{ q: 'Are veneers reversible?', a: 'Most involve some tooth preparation, so they are considered permanent — which is why we design and preview first.' }],
  },
  'full-mouth-rehabilitation': {
    icon: 'rehab',
    headline: 'Restoring comfort, function and confidence.',
    intro:
      'For worn, broken or missing teeth and bite problems, full-mouth rehabilitation rebuilds the smile in planned phases — combining implants, crowns and bite therapy into one coordinated plan.',
    benefits: [
      { title: 'One coordinated plan', text: 'Specialists plan together around one goal.' },
      { title: 'Phased & predictable', text: 'Clear phases, timelines and costs.' },
      { title: 'Function first', text: 'A stable, comfortable bite underpins lasting aesthetics.' },
    ],
    steps: [
      { title: 'Comprehensive records', text: 'CBCT, scans, bite analysis and photographs.' },
      { title: 'Team planning', text: 'Specialists agree a phased plan.' },
      { title: 'Provisionals', text: 'Test the new bite and look in temporary restorations.' },
      { title: 'Final restorations', text: 'Definitive crowns, bridges or implant restorations.' },
    ],
    idealFor: ['Severe wear', 'Multiple missing teeth', 'Bite collapse'],
    facts: [
      { label: 'Planning', value: '2–3 visits' },
      { label: 'Treatment', value: 'Phased over months' },
      { label: 'Finance', value: 'EMI options available*' },
    ],
    faqs: [{ q: 'How long does it take?', a: 'It depends on the plan — commonly a few months. Your written plan sets out each phase.' }],
  },
  emergency: {
    icon: 'emergency',
    headline: 'In pain? We’ll see you today.',
    intro:
      'We keep chair time reserved every day for dental emergencies — severe toothache, swelling, broken teeth and injuries. Call or WhatsApp us and we’ll guide you immediately.',
    benefits: [
      { title: 'Same-day slots', text: 'Emergency chair time reserved daily.' },
      { title: 'Rapid relief', text: 'Diagnosis and pain relief at the first visit.' },
      { title: 'Clear next steps', text: 'A plan for definitive treatment once you’re comfortable.' },
    ],
    steps: [
      { title: 'Call or WhatsApp', text: 'Our team triages your situation.' },
      { title: 'Same-day visit', text: 'Assessment, imaging and relief.' },
      { title: 'Follow-up', text: 'Definitive treatment planned calmly.' },
    ],
    idealFor: ['Severe toothache', 'Swelling', 'Broken or knocked-out teeth'],
    facts: [
      { label: 'Response', value: 'Same day' },
      { label: 'Hours', value: 'Mon–Sat; Sunday line open' },
      { label: 'Book via', value: 'Phone or WhatsApp' },
    ],
    faqs: [{ q: 'What if it’s after hours?', a: 'Call the emergency line. For facial swelling affecting breathing or swallowing, go to the nearest hospital emergency department immediately.' }],
  },
};

export type ServiceView = CatalogService & ServiceContent;

export const services: ServiceView[] = CATALOG_SERVICES.map((s) => ({ ...s, ...CONTENT[s.slug]! }));
export const getService = (slug: string) => services.find((s) => s.slug === slug);
