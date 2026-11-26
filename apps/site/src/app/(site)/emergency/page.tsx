import { AlertTriangle, MessageCircle, Phone } from 'lucide-react';
import { ContactForm } from '@/components/site/contact-form';
import { JsonLd } from '@/components/site/sections';
import { Button } from '@/components/ui/button';
import { faqSchema, pageMetadata } from '@/lib/seo';
import { site, whatsappLink } from '@/lib/site-config';

export const metadata = pageMetadata({
  title: 'Emergency dental care',
  description: 'Same-day emergency dental care in Kilpauk, Chennai for severe toothache, swelling, broken or knocked-out teeth. Call our emergency line now.',
  path: '/emergency',
});

const GUIDE = [
  { q: 'Knocked-out adult tooth', a: 'Hold it by the crown, not the root. Rinse briefly in milk or saline if dirty — don’t scrub. Try to place it back in the socket, or keep it in milk. Get to a dentist within 30–60 minutes.' },
  { q: 'Severe toothache', a: 'Rinse with warm salt water and take an over-the-counter painkiller you know you can take safely. Don’t place aspirin on the gum. Call us for a same-day appointment.' },
  { q: 'Broken or chipped tooth', a: 'Save any pieces, rinse your mouth and use a cold compress for swelling. Avoid chewing on that side until you’re seen.' },
  { q: 'Swelling of the face or jaw', a: 'Call us immediately. If swelling is spreading towards the eye or neck, or you have difficulty swallowing or breathing, go to the nearest hospital emergency department now.' },
];

export default function EmergencyPage() {
  return (
    <>
      <JsonLd data={faqSchema(GUIDE)} />
      <section className="relative overflow-hidden bg-ink-950 pt-40 pb-20 text-porcelain-50 grain">
        <div className="pointer-events-none absolute top-0 right-0 size-[34rem] glow [--glow:rgb(239_68_68/0.20)]" aria-hidden />
        <div className="container-luxe relative">
          <p className="eyebrow text-champagne-400">Emergency dental care</p>
          <h1 className="mt-5 max-w-4xl text-5xl leading-[1.02] sm:text-7xl">In pain? We’ll see you today.</h1>
          <p className="mt-6 max-w-2xl text-lg text-porcelain-200/75">Chair time is reserved every day for emergencies. Call or WhatsApp and our team will guide you straight away.</p>
          <div className="mt-10 flex flex-wrap gap-3">
            <Button asChild variant="gold" size="lg">
              <a href={site.emergencyPhoneHref}>
                <Phone aria-hidden /> Call {site.emergencyPhone}
              </a>
            </Button>
            <Button asChild variant="outline-light" size="lg">
              <a href={whatsappLink('Dental emergency: ')} target="_blank" rel="noopener noreferrer">
                <MessageCircle aria-hidden /> WhatsApp us
              </a>
            </Button>
          </div>
          <div role="note" className="mt-12 flex max-w-3xl gap-4 rounded-2xl border border-red-400/30 bg-red-500/10 p-6 text-sm leading-relaxed text-porcelain-100">
            <AlertTriangle className="size-5 shrink-0 text-red-300" aria-hidden />
            <p>
              <strong>Go to a hospital emergency department immediately</strong> if you have facial swelling affecting your eye or neck, difficulty breathing or swallowing, uncontrolled bleeding, or a head injury.
            </p>
          </div>
        </div>
      </section>
      <section className="py-24">
        <div className="container-luxe grid gap-16 lg:grid-cols-2">
          <div>
            <h2 className="text-4xl text-ink-900">What to do right now</h2>
            <dl className="mt-10 space-y-8">
              {GUIDE.map((g) => (
                <div key={g.q} className="border-l-2 border-champagne-500 pl-6">
                  <dt className="font-display text-2xl text-ink-900">{g.q}</dt>
                  <dd className="mt-2 leading-relaxed text-ink-500">{g.a}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="rounded-[2rem] bg-porcelain-100 p-8 sm:p-12">
            <h2 className="text-3xl text-ink-900">Request an urgent call-back</h2>
            <p className="mt-2 mb-8 text-ink-500">For the fastest response, please call. This form alerts our team immediately during clinic hours.</p>
            <ContactForm topic="EMERGENCY" submitLabel="Request urgent call-back" messagePlaceholder="Briefly describe what happened and where it hurts" />
          </div>
        </div>
      </section>
    </>
  );
}
