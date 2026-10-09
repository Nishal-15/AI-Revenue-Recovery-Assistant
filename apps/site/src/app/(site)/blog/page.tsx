import Link from 'next/link';
import { Reveal } from '@/components/site/motion';
import { PageHero } from '@/components/site/sections';
import { articles } from '@/content/journal';
import { pageMetadata } from '@/lib/seo';
import { fmtDate } from '@/lib/utils';

export const metadata = pageMetadata({
  title: 'Journal',
  description: 'Clear, evidence-based guides to aligners, implants, root canal treatment, whitening and caring for your smile — written by our specialists.',
  path: '/blog',
});

export default function BlogPage() {
  const [lead, ...rest] = articles;
  return (
    <>
      <PageHero
        eyebrow="The Journal"
        title={
          <>
            Considered guidance, <em className="text-gold italic">from our specialists.</em>
          </>
        }
      />
      <section className="py-24">
        <div className="container-luxe">
          <Reveal>
            <Link href={`/blog/${lead!.slug}`} className="group grid gap-10 rounded-[2rem] bg-porcelain-100 p-8 transition hover:bg-porcelain-200 sm:p-12 lg:grid-cols-2">
              <div className="relative aspect-[16/10] overflow-hidden rounded-2xl bg-ink-900">
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_30%,rgb(212_184_127/0.45),transparent_60%)]" />
                <span className="absolute bottom-6 left-6 font-display text-5xl text-porcelain-50/90 italic">{lead!.tags[0]}</span>
              </div>
              <div className="flex flex-col justify-center">
                <p className="eyebrow text-champagne-700">
                  {fmtDate(lead!.date)} · {lead!.readMinutes} min read
                </p>
                <h2 className="mt-4 text-4xl text-ink-900 sm:text-5xl">{lead!.title}</h2>
                <p className="mt-4 text-lg text-ink-500">{lead!.excerpt}</p>
                <p className="mt-6 text-sm font-semibold text-ink-700">{lead!.author}</p>
              </div>
            </Link>
          </Reveal>
          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {rest.map((a, i) => (
              <Reveal key={a.slug} delay={i * 0.06}>
                <Link href={`/blog/${a.slug}`} className="group flex h-full flex-col rounded-3xl border border-ink-900/[0.07] bg-white p-8 transition hover:-translate-y-1 hover:shadow-lift">
                  <p className="eyebrow text-champagne-700">{a.tags[0]}</p>
                  <h2 className="mt-4 flex-1 text-2xl text-ink-900">{a.title}</h2>
                  <p className="mt-4 text-sm text-ink-400">
                    {fmtDate(a.date)} · {a.readMinutes} min · {a.author}
                  </p>
                </Link>
              </Reveal>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
