import { Reveal } from '@/components/site/motion';
import { CtaBand, PageHero } from '@/components/site/sections';
import { BeforeAfter } from '@/components/site/widgets';
import { galleryCases } from '@/content/clinic';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  title: 'Smile gallery',
  description: 'Explore smile transformations — whitening, bonding, veneers and aligners — planned with digital smile design at äesthetiq foundation.',
  path: '/smile-gallery',
});

export default function GalleryPage() {
  const illustrative = galleryCases.some((c) => c.illustrative);
  return (
    <>
      <PageHero
        eyebrow="Smile gallery"
        title={
          <>
            Subtle changes, <em className="text-gold italic">remarkable</em> difference.
          </>
        }
        intro="Drag each comparison to see the transformation. Every result is planned digitally and tailored to the individual."
      />
      <section className="py-24">
        <div className="container-luxe">
          {illustrative && (
            <p className="mb-10 rounded-2xl bg-porcelain-100 px-6 py-4 text-sm text-ink-500">
              These are illustrative visualisations. Clinical photographs are published only with each patient’s written consent and are de-identified.
            </p>
          )}
          <div className="grid gap-10 md:grid-cols-2">
            {galleryCases.map((c, i) => (
              <Reveal key={c.id} delay={(i % 2) * 0.08}>
                <BeforeAfter before={c.before} after={c.after} title={c.title} />
                <div className="mt-5 flex items-start justify-between gap-6">
                  <div>
                    <h2 className="text-3xl text-ink-900">{c.title}</h2>
                    <p className="mt-1 text-ink-500">{c.note}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-champagne-200 px-3 py-1 text-xs font-semibold text-champagne-700">{c.treatment}</span>
                </div>
              </Reveal>
            ))}
          </div>
          <p className="mt-12 text-xs text-ink-400">Results vary between individuals. A consultation is required to assess suitability.</p>
        </div>
      </section>
      <CtaBand title="Imagine your smile, designed." />
    </>
  );
}
