/**
 * Journal articles shipped with the site (the CMS / blog API can add more).
 * Educational, non-promotional, aligned with DCI advertising guidance.
 */
export interface Article {
  slug: string;
  title: string;
  excerpt: string;
  date: string;
  readMinutes: number;
  author: string;
  tags: string[];
  body: { type: 'p' | 'h2' | 'ul'; text?: string; items?: string[] }[];
}

export const articles: Article[] = [
  {
    slug: 'clear-aligners-or-braces',
    title: 'Clear aligners or braces? How to choose with confidence',
    excerpt: 'Both straighten teeth beautifully. The right choice depends on your bite, your habits and how you live — here is how orthodontists think it through.',
    date: '2026-09-18',
    readMinutes: 6,
    author: 'Dr. Sana Kapoor',
    tags: ['orthodontics', 'aligners'],
    body: [
      { type: 'p', text: 'Modern orthodontics offers two excellent routes to a straighter smile: clear aligners — a series of removable, nearly invisible trays — and fixed braces, which today can be tooth-coloured and far lower in profile than many people remember. Neither is universally “better”. What matters is matching the tool to the problem.' },
      { type: 'h2', text: 'What aligners do particularly well' },
      { type: 'ul', items: ['Mild to moderate crowding and spacing', 'Relapse after previous orthodontic treatment', 'Patients who value discretion and easy cleaning', 'Busy professionals who travel and prefer fewer visits'] },
      { type: 'p', text: 'Because aligners are removable, you can brush and floss normally and eat without restrictions. The trade-off is discipline: aligners only work while they are worn, typically 20–22 hours a day.' },
      { type: 'h2', text: 'When braces may be the stronger option' },
      { type: 'p', text: 'Fixed braces work continuously, which can make them more efficient for complex rotations, significant bite corrections or large tooth movements. They are also a good fit for younger patients who might find it hard to wear aligners consistently.' },
      { type: 'h2', text: 'The questions we ask at your assessment' },
      { type: 'ul', items: ['What is the bite doing — not just how the front teeth look?', 'Are there gum or jaw-joint considerations?', 'How consistently can aligners realistically be worn?', 'What are your priorities: appearance during treatment, speed, or cost?'] },
      { type: 'p', text: 'A 3D scan lets us simulate the planned tooth movement before you commit, so you can see the expected result and timeline. Whichever route you choose, retainers afterwards are what keep the result stable for the long term.' },
    ],
  },
  {
    slug: 'microscope-root-canal-what-to-expect',
    title: 'What really happens during a microscope root canal',
    excerpt: 'Root canal treatment has an outdated reputation. Here is what modern, microscope-guided treatment actually involves — step by step.',
    date: '2026-08-27',
    readMinutes: 5,
    author: 'Dr. Arjun Iyer',
    tags: ['endodontics', 'comfort'],
    body: [
      { type: 'p', text: 'Inside each tooth is a space containing nerves and blood vessels — the pulp. Deep decay, a crack or trauma can inflame or infect it, causing lingering sensitivity, pain or swelling. Root canal treatment removes the affected pulp, disinfects the canals and seals them, allowing you to keep your natural tooth.' },
      { type: 'h2', text: 'Why a microscope makes a difference' },
      { type: 'p', text: 'Canals can be narrower than a human hair and are often curved or branched. Magnification with coaxial lighting lets the endodontist locate hidden canals and spot micro-cracks — details that influence how well the tooth heals.' },
      { type: 'h2', text: 'The appointment, step by step' },
      { type: 'ul', items: ['Local anaesthesia — the goal is that you feel pressure, not pain', 'A thin rubber sheet isolates the tooth and keeps it clean and dry', 'Canals are cleaned, shaped and disinfected', 'The canals are sealed and the tooth is closed with a filling'] },
      { type: 'p', text: 'Many treatments are completed in a single visit of 60–90 minutes; infected or complex teeth may need two. Afterwards, mild tenderness for a day or two is common and settles with simple pain relief.' },
      { type: 'h2', text: 'Protecting the tooth afterwards' },
      { type: 'p', text: 'Back teeth that have had root canal treatment are more prone to fracture, so a crown is often recommended. Your dentist will advise based on how much healthy tooth structure remains.' },
    ],
  },
  {
    slug: 'teeth-whitening-safe-and-lasting',
    title: 'Teeth whitening: what is safe, and what actually lasts',
    excerpt: 'From charcoal powders to clinic treatments — separating evidence from marketing, and how to keep a brighter smile.',
    date: '2026-07-30',
    readMinutes: 5,
    author: 'Dr. Ananya Mehra',
    tags: ['cosmetic', 'whitening'],
    body: [
      { type: 'p', text: 'Tooth colour comes from both surface stains (tea, coffee, spices, tobacco) and the natural shade of the dentine beneath enamel. Cleaning removes surface stain; whitening gels lighten the tooth itself by breaking down pigmented molecules.' },
      { type: 'h2', text: 'What we advise avoiding' },
      { type: 'ul', items: ['Abrasive “whitening” powders and charcoal, which can wear enamel', 'Unregulated gels bought online with unknown concentrations', 'Whitening over untreated decay or gum problems'] },
      { type: 'h2', text: 'How professional whitening works' },
      { type: 'p', text: 'We first check for decay, cracks and existing fillings or crowns — restorations do not whiten, so we plan around them. Gums are protected, and the gel concentration and timing are chosen for your enamel and sensitivity. Custom trays allow gentle top-ups at home.' },
      { type: 'h2', text: 'Making it last' },
      { type: 'ul', items: ['Rinse with water after tea or coffee', 'Keep up regular hygiene visits', 'Use your trays for occasional maintenance as advised'] },
      { type: 'p', text: 'Temporary sensitivity is common and usually settles within a day or two; desensitising treatments help. If you have very sensitive teeth, we may suggest a gentler, longer protocol.' },
    ],
  },
  {
    slug: 'dental-implants-step-by-step',
    title: 'Dental implants, step by step: from 3D scan to final smile',
    excerpt: 'How a single implant is planned and placed today — and why digital planning makes the experience calmer and more predictable.',
    date: '2026-06-24',
    readMinutes: 7,
    author: 'Dr. Vikram Rao',
    tags: ['implants', 'technology'],
    body: [
      { type: 'p', text: 'A dental implant is a small titanium or zirconia post that replaces the root of a missing tooth. Once the bone has bonded to it, a custom crown is attached — restoring appearance, chewing and confidence without affecting neighbouring teeth.' },
      { type: 'h2', text: '1. Assessment and 3D imaging' },
      { type: 'p', text: 'We review your medical history and examine the gums and bite. A CBCT scan shows bone height and width and the position of nerves and sinuses — information that ordinary X-rays cannot provide.' },
      { type: 'h2', text: '2. Planning around the final tooth' },
      { type: 'p', text: 'The implant is planned digitally from where the final tooth needs to be, not the other way round. This “restoration-driven” planning produces better aesthetics and easier long-term cleaning.' },
      { type: 'h2', text: '3. Guided placement' },
      { type: 'p', text: 'A 3D-printed guide transfers the plan precisely. Placement is usually done under local anaesthesia, and many patients return to normal activities the next day.' },
      { type: 'h2', text: '4. Healing and the final crown' },
      { type: 'p', text: 'Bone integration typically takes 8–16 weeks. An intraoral scan then captures the implant position for a custom ceramic crown, matched to your neighbouring teeth.' },
      { type: 'h2', text: 'Looking after your implant' },
      { type: 'ul', items: ['Clean around it as carefully as a natural tooth', 'Keep regular hygiene visits', 'Tell us about grinding — a night guard may protect your investment'] },
    ],
  },
];

export const getArticle = (slug: string) => articles.find((a) => a.slug === slug);
