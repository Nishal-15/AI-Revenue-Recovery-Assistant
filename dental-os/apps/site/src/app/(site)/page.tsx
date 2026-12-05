import { ArrowRight, ArrowUpRight, BellRing, CalendarCheck, ShieldCheck, Stethoscope } from 'lucide-react';
import Link from 'next/link';
import { DoctorPortrait, ServiceGlyph } from '@/components/site/art';
import { HomeHero } from '@/components/site/hero';
import { Reveal } from '@/components/site/motion';
import { CtaBand, JsonLd, SectionHeading } from '@/components/site/sections';
import { BeforeAfter, MapFacade } from '@/components/site/widgets';
import { Button } from '@/components/ui/button';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/radix';
import { doctors, galleryCases, homeFaqs, technology, testimonials } from '@/content/clinic';
import { services } from '@/content/services';
import { faqSchema } from '@/lib/seo';
import { site } from '@/lib/site-config';
import { inr } from '@/lib/utils';

const PILLARS = [
  { n: '01', title: 'Design before dentistry', text: 'Every cosmetic plan begins on screen and as a try-in mock-up, so you approve the result before treatment starts.' },
  { n: '02', title: 'Precision you can see', text: 'CBCT imaging, intraoral scanning and the dental microscope bring accuracy — and transparency — to every step.' },
  { n: '03', title: 'Time, given generously', text: 'Longer appointments, private suites and a concierge team mean you are never rushed and never kept waiting.' },
];

export default function HomePage() {
  const featured = services.filter((s) => ['smile-design', 'dental-implants', 'braces-aligners', 'teeth-whitening', 'root-canal', 'pediatric-dentistry'].includes(s.slug));
  const showcase = galleryCases[2]!;
  return (
    <>
      <JsonLd data={faqSchema(homeFaqs)} />
      <HomeHero />

      {/* Marquee */}
      <section aria-label="Treatments" className="overflow-hidden border-y border-ink-900/[0.06] bg-porcelain-100 py-6">
        <div className="flex w-max animate-marquee gap-12 whitespace-nowrap">
          {[...services, ...services].map((s, i) => (
            <span key={i} className="flex items-center gap-12 font-display text-2xl text-ink-500 italic">
              {s.name}
              <span className="size-1.5 rounded-full bg-champagne-500" aria-hidden />
            </span>
          ))}
        </div>
      </section>

      {/* Approach */}
      <section className="py-28 sm:py-36">
        <div className="container-luxe grid gap-16 lg:grid-cols-[1fr_1.3fr]">
          <SectionHeading
            eyebrow="The äesthetiq approach"
            title={
              <>
                Dentistry, <em className="text-champagne-700 italic">reconsidered</em> as a craft.
              </>
            }
            intro="We combine specialist expertise with digital planning and an atelier’s attention to detail — so results feel natural, last longer and arrive without surprises."
          />
          <div className="grid gap-px overflow-hidden rounded-3xl bg-ink-900/[0.07]">
            {PILLARS.map((p, i) => (
              <Reveal key={p.n} delay={i * 0.08} className="flex gap-8 bg-porcelain-50 p-8 sm:p-10">
                <span className="font-display text-5xl text-champagne-500">{p.n}</span>
                <div>
                  <h3 className="text-3xl text-ink-900">{p.title}</h3>
                  <p className="mt-3 leading-relaxed text-ink-500">{p.text}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Signature treatments */}
      <section className="bg-porcelain-100 py-28 sm:py-36">
        <div className="container-luxe">
          <div className="flex flex-col justify-between gap-8 md:flex-row md:items-end">
            <SectionHeading eyebrow="Signature treatments" title="Considered care, for every smile." />
            <Button asChild variant="outline">
              <Link href="/services">
                All treatments <ArrowRight aria-hidden />
              </Link>
            </Button>
          </div>
          <div className="mt-16 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {featured.map((s, i) => (
              <Reveal key={s.slug} delay={(i % 3) * 0.08}>
                <Link
                  href={`/services/${s.slug}`}
                  className="group relative flex h-full flex-col overflow-hidden rounded-3xl border border-ink-900/[0.06] bg-white p-8 transition duration-500 hover:-translate-y-1 hover:shadow-lift"
                >
                  <div className="absolute -top-20 -right-20 size-48 rounded-full bg-champagne-200/0 blur-2xl transition duration-700 group-hover:bg-champagne-200/70" aria-hidden />
                  <ServiceGlyph icon={s.icon} className="relative size-12 text-champagne-600" />
                  <h3 className="relative mt-8 text-3xl text-ink-900">{s.name}</h3>
                  <p className="relative mt-3 flex-1 leading-relaxed text-ink-500">{s.shortDescription}</p>
                  <div className="relative mt-8 flex items-center justify-between border-t border-ink-900/[0.06] pt-5 text-sm">
                    <span className="text-ink-400">
                      From <span className="font-semibold text-ink-800">{inr(s.basePricePaise)}</span>
                    </span>
                    <span className="grid size-10 place-items-center rounded-full border border-ink-900/10 transition group-hover:border-champagne-500 group-hover:bg-champagne-500 group-hover:text-ink-950">
                      <ArrowUpRight className="size-4" aria-hidden />
                    </span>
                  </div>
                </Link>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Smile design journey */}
      <section className="relative overflow-hidden bg-ink-950 py-28 text-porcelain-50 grain sm:py-36">
        <div className="pointer-events-none absolute top-0 right-0 size-[40rem] glow [--glow:rgb(184_147_90/0.20)]" aria-hidden />
        <div className="container-luxe relative grid items-center gap-16 lg:grid-cols-2">
          <div>
            <SectionHeading
              tone="light"
              eyebrow="Digital smile design"
              title={
                <>
                  See your smile <em className="text-gold italic">before</em> it exists.
                </>
              }
              intro="Photographs, video and a 3D scan become a design built around your face. You preview it on screen, then wear a reversible mock-up — and only then decide."
            />
            <ol className="mt-12 space-y-6">
              {['Records in 30 minutes — scan, photos, short video', 'Your design, previewed within a week', 'Try-in mock-up you can see and feel', 'A plan with clear phases and fees'].map((step, i) => (
                <Reveal as="li" key={step} delay={i * 0.06} className="flex items-center gap-5">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full border border-champagne-500/40 font-display text-lg text-champagne-300">{i + 1}</span>
                  <span className="text-porcelain-100/85">{step}</span>
                </Reveal>
              ))}
            </ol>
            <Button asChild variant="gold" size="lg" className="mt-12">
              <Link href="/services/smile-design">Discover smile design</Link>
            </Button>
          </div>
          <Reveal delay={0.15}>
            <div className="glass rounded-[2rem] p-3">
              <BeforeAfter before={showcase.before} after={showcase.after} title={showcase.title} />
              <div className="flex items-center justify-between px-3 pt-4 pb-1 text-sm">
                <span className="text-porcelain-100">{showcase.treatment}</span>
                <span className="text-xs text-porcelain-200/60">Illustrative visualisation · drag to compare</span>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* Technology */}
      <section className="py-28 sm:py-36">
        <div className="container-luxe">
          <SectionHeading align="center" eyebrow="Technology" title="Clinical precision, quietly delivered." intro="Equipment chosen not for show, but because it makes treatment safer, more comfortable and more predictable." />
          <div className="mt-16 grid gap-px overflow-hidden rounded-3xl bg-ink-900/[0.07] sm:grid-cols-2 lg:grid-cols-4">
            {technology.slice(0, 4).map((t, i) => (
              <Reveal key={t.name} delay={i * 0.06} className="flex flex-col bg-porcelain-50 p-8">
                <span className="eyebrow text-champagne-700">{t.benefit}</span>
                <h3 className="mt-4 text-2xl text-ink-900">{t.name}</h3>
                <p className="mt-3 text-sm leading-relaxed text-ink-500">{t.summary}</p>
              </Reveal>
            ))}
          </div>
          <div className="mt-10 text-center">
            <Button asChild variant="link">
              <Link href="/technology">Explore all technology →</Link>
            </Button>
          </div>
        </div>
      </section>

      {/* Doctors */}
      <section className="bg-porcelain-100 py-28 sm:py-36">
        <div className="container-luxe">
          <div className="flex flex-col justify-between gap-8 md:flex-row md:items-end">
            <SectionHeading eyebrow="The specialists" title="A team of specialists, under one roof." intro="Each discipline is led by a postgraduate specialist — so your plan is designed by the right expert at every step." />
            <Button asChild variant="outline">
              <Link href="/doctors">Meet the doctors</Link>
            </Button>
          </div>
          <div className="mt-16 grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-5">
            {doctors.map((d, i) => (
              <Reveal key={d.slug} delay={i * 0.06}>
                <Link href={`/doctors/${d.slug}`} className="group block">
                  <div className="aspect-[300/380] overflow-hidden rounded-2xl transition duration-700 group-hover:shadow-lift">
                    <DoctorPortrait name={d.name} color={d.colorHex} className="transition duration-700 group-hover:scale-[1.03]" />
                  </div>
                  <h3 className="mt-4 text-xl text-ink-900">{d.name}</h3>
                  <p className="text-sm text-ink-500">{d.specialization}</p>
                </Link>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Stories */}
      <section className="overflow-hidden py-28 sm:py-36" aria-label="Patient stories">
        <div className="container-luxe">
          <SectionHeading eyebrow="Patient stories" title="In their words." />
        </div>
        <div className="mt-14 flex w-max animate-marquee gap-6 hover:[animation-play-state:paused]">
          {[...testimonials, ...testimonials].map((t, i) => (
            <figure key={i} className="w-[22rem] shrink-0 rounded-3xl border border-ink-900/[0.06] bg-white p-8 shadow-soft" aria-hidden={i >= testimonials.length || undefined}>
              <blockquote className="font-display text-[1.45rem] leading-snug text-ink-800">“{t.quote}”</blockquote>
              <figcaption className="mt-6 flex items-center justify-between text-sm">
                <span>
                  <span className="font-semibold text-ink-800">{t.name}</span>
                  <span className="block text-ink-400">{t.treatment}</span>
                </span>
                {t.illustrative && <span className="rounded-full bg-porcelain-200 px-2 py-0.5 text-[0.65rem] text-ink-600">Illustrative</span>}
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      {/* Patient portal */}
      <section className="py-12 sm:py-20">
        <div className="container-luxe">
          <div className="relative overflow-hidden rounded-[2.5rem] bg-gradient-to-br from-mist-200 via-porcelain-100 to-champagne-200 p-8 sm:p-14 lg:p-20">
            <div className="grid items-center gap-14 lg:grid-cols-2">
              <SectionHeading
                eyebrow="Your patient portal"
                title="Your care, beautifully organised."
                intro="Every patient receives a unique Patient ID and a private, encrypted portal: request a visit, see when it’s confirmed, follow your review dates and choose your own reminders."
              />
              <Reveal delay={0.1} className="grid gap-4 sm:grid-cols-2">
                {[
                  { Icon: CalendarCheck, title: 'Request a visit', text: 'Choose a day and morning, afternoon or evening — we confirm the exact time.' },
                  { Icon: BellRing, title: 'Reminders you choose', text: 'Set your own reminder for review dates; we also remind you before every visit.' },
                  { Icon: Stethoscope, title: 'Reviews with your doctor', text: 'Follow-up dates set by your doctor, all in one place.' },
                  { Icon: ShieldCheck, title: 'Private by design', text: 'Encrypted, access-logged and always under your control.' },
                ].map(({ Icon, title, text }) => (
                  <div key={title} className="glass-light rounded-2xl p-6">
                    <Icon className="size-5 text-champagne-700" aria-hidden />
                    <p className="mt-4 font-semibold text-ink-900">{title}</p>
                    <p className="mt-1.5 text-sm leading-relaxed text-ink-500">{text}</p>
                  </div>
                ))}
              </Reveal>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ + visit */}
      <section className="py-28 sm:py-36">
        <div className="container-luxe grid gap-16 lg:grid-cols-2">
          <div>
            <SectionHeading eyebrow="Questions" title="Good to know." />
            <Accordion type="single" collapsible className="mt-10 text-ink-800">
              {homeFaqs.map((f, i) => (
                <AccordionItem key={f.q} value={`f${i}`}>
                  <AccordionTrigger className="font-display text-2xl">{f.q}</AccordionTrigger>
                  <AccordionContent className="text-ink-500">{f.a}</AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
          <div>
            <SectionHeading eyebrow="Visit the atelier" title={`${site.address.locality}, ${site.address.city}`} intro={`${site.address.street}. Directions are shared with your booking confirmation.`} />
            <MapFacade className="mt-10 h-[26rem]" />
            <ul className="mt-6 grid gap-2 text-sm text-ink-600 sm:grid-cols-2">
              {site.hours.map((h) => (
                <li key={h.days} className="rounded-2xl bg-porcelain-100 px-5 py-4">
                  <span className="block font-semibold text-ink-800">{h.days}</span>
                  {h.time}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <CtaBand />
    </>
  );
}
