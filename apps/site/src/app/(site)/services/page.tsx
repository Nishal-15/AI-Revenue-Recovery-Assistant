import { ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import { ServiceGlyph } from '@/components/site/art';
import { Reveal } from '@/components/site/motion';
import { CtaBand, JsonLd, PageHero } from '@/components/site/sections';
import { services } from '@/content/services';
import { breadcrumbSchema, pageMetadata } from '@/lib/seo';
import { inr, titleCase } from '@/lib/utils';

export const metadata = pageMetadata({
  title: 'Treatments',
  description: 'Smile design, veneers, whitening, guided dental implants, clear aligners, microscope root canals, children’s dentistry and emergency care in Kilpauk, Chennai.',
  path: '/services',
});

export default function ServicesPage() {
  return (
    <>
      <JsonLd data={breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Treatments', path: '/services' }])} />
      <PageHero
        eyebrow="Treatments"
        title={
          <>
            Every treatment, <em className="text-gold italic">considered.</em>
          </>
        }
        intro="From a first consultation to full-mouth rehabilitation, each treatment is planned digitally and led by the right specialist."
      />
      <section className="py-24">
        <div className="container-luxe grid gap-px overflow-hidden rounded-3xl bg-ink-900/[0.07] md:grid-cols-2">
          {services.map((s, i) => (
            <Reveal key={s.slug} delay={(i % 2) * 0.06} className="bg-porcelain-50">
              <Link href={`/services/${s.slug}`} className="group flex h-full gap-6 p-8 transition hover:bg-white sm:p-10">
                <ServiceGlyph icon={s.icon} className="size-12 shrink-0 text-champagne-600" />
                <div className="flex-1">
                  <p className="eyebrow text-ink-400">{titleCase(s.category)}</p>
                  <h2 className="mt-2 text-3xl text-ink-900">{s.name}</h2>
                  <p className="mt-3 leading-relaxed text-ink-500">{s.shortDescription}</p>
                  <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-ink-500">
                    <span>
                      From <strong className="font-semibold text-ink-800">{inr(s.basePricePaise)}</strong>
                    </span>
                    <span>{s.durationMinutes} min visit</span>
                    {!s.isBookableOnline && <span className="text-champagne-700">By consultation</span>}
                  </div>
                </div>
                <ArrowUpRight className="size-5 shrink-0 text-ink-300 transition group-hover:text-champagne-600" aria-hidden />
              </Link>
            </Reveal>
          ))}
        </div>
        <p className="container-luxe mt-6 text-xs text-ink-400">
          Prices are indicative starting fees; your dentist confirms the fee after examination. GST applies only to cosmetic procedures. *EMI subject to approval.
        </p>
      </section>
      <CtaBand />
    </>
  );
}
