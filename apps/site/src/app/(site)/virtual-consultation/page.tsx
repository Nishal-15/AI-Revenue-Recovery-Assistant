import { Laptop, ShieldCheck, Sparkles, Stethoscope } from 'lucide-react';
import Link from 'next/link';
import { ContactForm } from '@/components/site/contact-form';
import { Reveal } from '@/components/site/motion';
import { JsonLd, PageHero, SectionHeading } from '@/components/site/sections';
import { Button } from '@/components/ui/button';
import { faqSchema, pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  title: 'Virtual consultation',
  description: 'Speak to a specialist from home — second opinions, smile-design previews and treatment follow-ups by secure video, under India’s Telemedicine Practice Guidelines.',
  path: '/virtual-consultation',
});

const FAQS = [
  { q: 'What can a virtual consultation cover?', a: 'Second opinions on existing treatment plans, cosmetic goals and smile-design previews, aligner progress checks and post-treatment follow-ups.' },
  { q: 'What can’t be done remotely?', a: 'Diagnosis that needs an examination or imaging. If your dentist needs to see you in person, we’ll arrange a visit and adjust the fee.' },
  { q: 'Is it private?', a: 'Sessions use an encrypted video service, are never recorded without your permission, and notes are stored securely in your record.' },
];

export default function VirtualConsultationPage() {
  return (
    <>
      <JsonLd data={faqSchema(FAQS)} />
      <PageHero
        eyebrow="Virtual consultation"
        title={
          <>
            Expert advice, <em className="text-gold italic">wherever you are.</em>
          </>
        }
        intro="A 30-minute secure video consultation with a specialist — ideal for second opinions, smile-design previews and follow-ups."
      >
        <Button asChild variant="gold" size="lg">
          <Link href="/book?service=consultation&mode=VIRTUAL">Book a virtual consultation</Link>
        </Button>
      </PageHero>
      <section className="py-24">
        <div className="container-luxe grid gap-6 md:grid-cols-4">
          {[
            { Icon: Sparkles, t: 'Smile previews', d: 'Share photos and see what’s possible.' },
            { Icon: Stethoscope, t: 'Second opinions', d: 'An unbiased view on a proposed plan.' },
            { Icon: Laptop, t: 'Follow-ups', d: 'Aligner checks and post-op reviews.' },
            { Icon: ShieldCheck, t: 'Private & secure', d: 'Encrypted video, consent-based recording.' },
          ].map(({ Icon, t, d }, i) => (
            <Reveal key={t} delay={i * 0.06} className="rounded-3xl bg-porcelain-100 p-8">
              <Icon className="size-6 text-champagne-700" aria-hidden />
              <h2 className="mt-6 text-2xl text-ink-900">{t}</h2>
              <p className="mt-2 text-sm text-ink-500">{d}</p>
            </Reveal>
          ))}
        </div>
      </section>
      <section className="bg-porcelain-100 py-24">
        <div className="container-luxe grid gap-16 lg:grid-cols-2">
          <div>
            <SectionHeading eyebrow="How it works" title="Three simple steps." />
            <ol className="mt-10 space-y-6 text-ink-600">
              <li><strong className="text-ink-900">1. Book a time</strong> — choose “virtual” when booking, or send a request.</li>
              <li><strong className="text-ink-900">2. Share photos</strong> — we’ll send a secure upload link and a short guide.</li>
              <li><strong className="text-ink-900">3. Meet your specialist</strong> — join from your phone or laptop; receive written notes afterwards.</li>
            </ol>
            <dl className="mt-12 space-y-6">
              {FAQS.map((f) => (
                <div key={f.q}>
                  <dt className="font-display text-2xl text-ink-900">{f.q}</dt>
                  <dd className="mt-2 text-ink-500">{f.a}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="rounded-[2rem] bg-white p-8 shadow-soft sm:p-12">
            <h2 className="text-3xl text-ink-900">Request a call-back</h2>
            <p className="mt-2 mb-8 text-ink-500">Prefer to talk first? Tell us what you’d like to discuss.</p>
            <ContactForm topic="VIRTUAL_CONSULTATION" submitLabel="Request virtual consultation" messagePlaceholder="e.g. I’d like a second opinion on a crown recommendation" />
          </div>
        </div>
      </section>
    </>
  );
}
