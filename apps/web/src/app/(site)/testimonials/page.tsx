import { Reveal } from '@/components/site/motion';
import { CtaBand, PageHero } from '@/components/site/sections';
import { testimonials } from '@/content/clinic';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  title: 'Patient stories',
  description: 'Patients share their experience of smile design, implants, aligners, root canal treatment and family dentistry at äesthetiq foundation.',
  path: '/testimonials',
});

export default function TestimonialsPage() {
  const illustrative = testimonials.some((t) => t.illustrative);
  return (
    <>
      <PageHero
        eyebrow="Patient stories"
        title={
          <>
            In their <em className="text-gold italic">own words.</em>
          </>
        }
        intro={
          illustrative
            ? 'Illustrative stories are shown here until verified patient stories, shared with written consent, are added.'
            : 'Stories are shared with each patient’s written consent. Names are abbreviated to protect privacy.'
        }
      />
      <section className="py-24">
        <div className="container-luxe columns-1 gap-6 md:columns-2 lg:columns-3">
          {testimonials.map((t, i) => (
            <Reveal key={t.name} delay={(i % 3) * 0.06} className="mb-6 break-inside-avoid">
              <figure className="rounded-3xl border border-ink-900/[0.07] bg-white p-9 shadow-soft">
                <span className="font-display text-6xl leading-none text-champagne-400" aria-hidden>
                  “
                </span>
                <blockquote className="mt-2 font-display text-2xl leading-snug text-ink-800">{t.quote}</blockquote>
                <figcaption className="mt-6 flex items-center justify-between gap-4 text-sm">
                  <span>
                    <span className="block font-semibold text-ink-800">{t.name}</span>
                    <span className="text-ink-400">{t.treatment}</span>
                  </span>
                  {t.illustrative && <span className="rounded-full bg-porcelain-200 px-2 py-0.5 text-[0.65rem] text-ink-600">Illustrative</span>}
                </figcaption>
              </figure>
            </Reveal>
          ))}
        </div>
      </section>
      <CtaBand />
    </>
  );
}
