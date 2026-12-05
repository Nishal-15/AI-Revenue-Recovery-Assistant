import { Reveal } from '@/components/site/motion';
import { CtaBand, PageHero, SectionHeading } from '@/components/site/sections';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  title: 'About the clinic',
  description: 'äesthetiq foundation is a specialist-led dental atelier in Kilpauk, Chennai — combining digital planning, clinical precision and genuinely unhurried care.',
  path: '/about',
});

const VALUES = [
  { title: 'Honest advice', text: 'We recommend the least invasive option that meets your goals — and tell you when treatment isn’t needed.' },
  { title: 'Transparent fees', text: 'Written plans with phases and fees before treatment begins. No surprises, no pressure.' },
  { title: 'Safety without compromise', text: 'Class B sterilisation with instrument traceability, single-use items wherever possible, and strict infection-control audits.' },
  { title: 'Privacy as a principle', text: 'Encrypted records, access logging and a patient portal that shows only what you need: your visits, reviews and reminders.' },
];

const NUMBERS = [
  { value: '5', label: 'specialist disciplines' },
  { value: '45 min', label: 'first consultations' },
  { value: '3D', label: 'planning for every implant' },
  { value: '1', label: 'coordinated plan' },
];

export default function AboutPage() {
  return (
    <>
      <PageHero
        eyebrow="About äesthetiq foundation"
        title={
          <>
            A dental atelier, built around <em className="text-gold italic">you.</em>
          </>
        }
        intro="We founded äesthetiq foundation on a simple belief: exceptional dentistry is equal parts science and craft — and it should feel calm, personal and completely transparent."
      />
      <section className="py-24 sm:py-32">
        <div className="container-luxe grid gap-16 lg:grid-cols-2">
          <SectionHeading eyebrow="Our story" title="Where clinical rigour meets an atelier’s eye." />
          <Reveal className="space-y-6 text-lg leading-relaxed text-ink-500">
            <p>
              Too often, dental care is rushed — a quick look, a treatment recommendation, a bill. We wanted the opposite: time to listen, the tools to see clearly, and a team of specialists who plan together.
            </p>
            <p>
              Every patient begins with an unhurried consultation in a private suite. We show you what we see on screen, explain each option in plain language, and give you a written plan with clear fees. Cosmetic work is designed digitally and previewed in your mouth before anything permanent happens.
            </p>
            <p>
              Behind the calm is a rigorous clinical system: specialist-led care, hospital-grade sterilisation, and a secure digital record that you can access anytime.
            </p>
          </Reveal>
        </div>
      </section>
      <section className="bg-ink-950 py-20 text-porcelain-50 grain relative">
        <dl className="container-luxe grid grid-cols-2 gap-10 lg:grid-cols-4">
          {NUMBERS.map((n) => (
            <div key={n.label}>
              <dt className="sr-only">{n.label}</dt>
              <dd className="font-display text-6xl text-gold">{n.value}</dd>
              <dd className="mt-2 text-sm tracking-wide text-porcelain-200/70">{n.label}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="py-24 sm:py-32">
        <div className="container-luxe">
          <SectionHeading align="center" eyebrow="What we stand for" title="Four promises." />
          <div className="mt-16 grid gap-6 md:grid-cols-2">
            {VALUES.map((v, i) => (
              <Reveal key={v.title} delay={(i % 2) * 0.08} className="rounded-3xl border border-ink-900/[0.07] bg-white p-10">
                <span className="font-display text-4xl text-champagne-500">0{i + 1}</span>
                <h3 className="mt-4 text-3xl text-ink-900">{v.title}</h3>
                <p className="mt-3 leading-relaxed text-ink-500">{v.text}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>
      <CtaBand />
    </>
  );
}
