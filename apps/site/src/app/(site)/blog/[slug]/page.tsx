import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CtaBand, JsonLd } from '@/components/site/sections';
import { articles, getArticle } from '@/content/journal';
import { articleSchema, breadcrumbSchema, pageMetadata } from '@/lib/seo';
import { fmtDate } from '@/lib/utils';

export const dynamicParams = false;
export const generateStaticParams = () => articles.map((a) => ({ slug: a.slug }));

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const a = getArticle((await params).slug);
  if (!a) return {};
  return pageMetadata({ title: a.title, description: a.excerpt, path: `/blog/${a.slug}` });
}

export default async function ArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const a = getArticle((await params).slug);
  if (!a) notFound();
  const more = articles.filter((x) => x.slug !== a.slug).slice(0, 2);
  return (
    <>
      <JsonLd
        data={[
          articleSchema({ slug: a.slug, title: a.title, excerpt: a.excerpt, date: a.date, author: a.author }),
          breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Journal', path: '/blog' }, { name: a.title, path: `/blog/${a.slug}` }]),
        ]}
      />
      <article className="pt-36 pb-24">
        <header className="container-luxe max-w-3xl">
          <nav aria-label="Breadcrumb" className="text-sm text-ink-400">
            <Link href="/blog" className="hover:text-ink-800">
              Journal
            </Link>{' '}
            / <span className="capitalize">{a.tags[0]}</span>
          </nav>
          <h1 className="mt-6 text-5xl leading-[1.05] text-ink-900 sm:text-6xl">{a.title}</h1>
          <p className="mt-6 text-xl leading-relaxed text-ink-500">{a.excerpt}</p>
          <p className="mt-8 border-y border-ink-900/[0.07] py-4 text-sm text-ink-500">
            By <span className="font-semibold text-ink-800">{a.author}</span> · <time dateTime={a.date}>{fmtDate(a.date)}</time> · {a.readMinutes} min read
          </p>
        </header>
        <div className="prose-luxe container-luxe mt-12 max-w-3xl">
          {a.body.map((b, i) =>
            b.type === 'h2' ? (
              <h2 key={i}>{b.text}</h2>
            ) : b.type === 'ul' ? (
              <ul key={i}>
                {b.items!.map((it) => (
                  <li key={it}>{it}</li>
                ))}
              </ul>
            ) : (
              <p key={i}>{b.text}</p>
            ),
          )}
          <p className="mt-10 rounded-2xl bg-porcelain-100 p-6 text-sm">
            This article is general information and not a substitute for personal clinical advice. <Link href="/book">Book a consultation</Link> to discuss your situation.
          </p>
        </div>
      </article>
      <section className="border-t border-ink-900/[0.07] py-16">
        <div className="container-luxe grid max-w-3xl gap-4">
          <p className="eyebrow text-champagne-700">Keep reading</p>
          {more.map((m) => (
            <Link key={m.slug} href={`/blog/${m.slug}`} className="font-display text-3xl text-ink-900 hover:text-champagne-700">
              {m.title}
            </Link>
          ))}
        </div>
      </section>
      <CtaBand />
    </>
  );
}
