import { Check } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DoctorPortrait, ServiceGlyph } from '@/components/site/art';
import { Reveal } from '@/components/site/motion';
import { CtaBand, FactsRow, JsonLd, PageHero, SectionHeading } from '@/components/site/sections';
import { Button } from '@/components/ui/button';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/radix';
import { doctors } from '@/content/clinic';
import { getService, services } from '@/content/services';
import { breadcrumbSchema, faqSchema, pageMetadata, procedureSchema } from '@/lib/seo';
import { site } from '@/lib/site-config';
import { inr } from '@/lib/utils';

export const dynamicParams = false;
export const generateStaticParams = () => services.map((s) => ({ slug: s.slug }));

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const s = getService((await params).slug);
  if (!s) return {};
  return pageMetadata({ title: s.name, description: `${s.shortDescription} ${s.headline}`.slice(0, 158), path: `/services/${s.slug}` });
}

export default async function ServicePage({ params }: { params: Promise<{ slug: string }> }) {
  const s = getService((await params).slug);
  if (!s) notFound();
  const team = doctors.filter((d) => d.services.includes(s.slug));
  return (
    <>
      <JsonLd
        data={[
          procedureSchema({ slug: s.slug, name: s.name, description: s.intro, howPerformed: s.steps.map((x) => x.text).join(' '), followup: s.facts.map((f) => `${f.label}: ${f.value}`).join('; ') }),
          faqSchema(s.faqs),
          breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Treatments', path: '/services' }, { name: s.name, path: `/services/${s.slug}` }]),
        ]}
      />
      <PageHero eyebrow={s.name} title={s.headline} intro={s.intro}>
        <div className="flex flex-wrap items-center gap-3">
          {s.isBookableOnline ? (
            <Button asChild variant="gold" size="lg">
              <Link href={`/book?service=${s.slug}`}>Book {s.slug === 'consultation' ? 'a consultation' : 'an assessment'}</Link>
            </Button>
          ) : s.slug === 'emergency' ? (
            <Button asChild variant="gold" size="lg">
              <a href={site.emergencyPhoneHref}>Call {site.emergencyPhone}</a>
            </Button>
          ) : (
            <Button asChild variant="gold" size="lg">
              <Link href="/book?service=consultation">Start with a consultation</Link>
            </Button>
          )}
          <span className="text-sm text-porcelain-200/70">
            From {inr(s.basePricePaise)}
            {s.priceNote ? ` · ${s.priceNote}` : ''}
          </span>
        </div>
      </PageHero>

      <section className="py-24">
        <div className="container-luxe grid gap-16 lg:grid-cols-[1fr_1.4fr]">
          <div className="space-y-8">
            <ServiceGlyph icon={s.icon} className="size-16 text-champagne-600" />
            <FactsRow facts={s.facts} />
            <div className="rounded-3xl bg-porcelain-100 p-8">
              <p className="eyebrow text-champagne-700">Ideal for</p>
              <ul className="mt-4 space-y-3">
                {s.idealFor.map((x) => (
                  <li key={x} className="flex items-start gap-3 text-ink-700">
                    <Check className="mt-0.5 size-4 shrink-0 text-champagne-600" aria-hidden /> {x}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div>
            <SectionHeading eyebrow="Why it’s different here" title="The details that matter." />
            <div className="mt-10 grid gap-5 sm:grid-cols-3">
              {s.benefits.map((b, i) => (
                <Reveal key={b.title} delay={i * 0.06} className="rounded-2xl border border-ink-900/[0.07] bg-white p-6">
                  <h3 className="text-xl text-ink-900">{b.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-500">{b.text}</p>
                </Reveal>
              ))}
            </div>
            <h2 className="mt-16 text-3xl text-ink-900">What to expect</h2>
            <ol className="mt-8 space-y-6 border-l border-champagne-400/50 pl-8">
              {s.steps.map((step, i) => (
                <Reveal as="li" key={step.title} delay={i * 0.05} className="relative">
                  <span className="absolute top-0 -left-[2.65rem] grid size-7 place-items-center rounded-full bg-champagne-500 text-xs font-bold text-ink-950">{i + 1}</span>
                  <h3 className="font-sans text-lg font-semibold text-ink-900">{step.title}</h3>
                  <p className="mt-1 text-ink-500">{step.text}</p>
                </Reveal>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {team.length > 0 && (
        <section className="bg-porcelain-100 py-24">
          <div className="container-luxe">
            <SectionHeading eyebrow="Your clinicians" title="Led by specialists." />
            <div className="mt-12 grid grid-cols-2 gap-6 md:grid-cols-4">
              {team.map((d) => (
                <Link key={d.slug} href={`/doctors/${d.slug}`} className="group">
                  <div className="aspect-[300/380] overflow-hidden rounded-2xl">
                    <DoctorPortrait name={d.name} color={d.colorHex} />
                  </div>
                  <p className="mt-3 font-display text-xl text-ink-900">{d.name}</p>
                  <p className="text-sm text-ink-500">{d.specialization}</p>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="py-24">
        <div className="container-luxe max-w-4xl">
          <SectionHeading eyebrow="Questions" title={`About ${s.name.toLowerCase()}`} />
          <Accordion type="single" collapsible className="mt-8 text-ink-800">
            {s.faqs.map((f, i) => (
              <AccordionItem key={f.q} value={`q${i}`}>
                <AccordionTrigger className="font-display text-2xl">{f.q}</AccordionTrigger>
                <AccordionContent className="text-ink-500">{f.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
          <p className="mt-8 text-xs text-ink-400">Information on this page is general and not a substitute for a clinical examination. Individual results vary.</p>
        </div>
      </section>
      <CtaBand />
    </>
  );
}
