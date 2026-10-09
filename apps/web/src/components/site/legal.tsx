import type { ReactNode } from 'react';

export function LegalPage({ title, updated, intro, sections }: { title: string; updated: string; intro: ReactNode; sections: { h: string; body: ReactNode }[] }) {
  return (
    <article className="pt-36 pb-24">
      <div className="container-luxe max-w-3xl">
        <p className="eyebrow text-champagne-700">Legal & compliance</p>
        <h1 className="mt-4 text-5xl text-ink-900 sm:text-6xl">{title}</h1>
        <p className="mt-4 text-sm text-ink-400">Last updated {updated}</p>
        <div className="prose-luxe mt-10">
          <p>{intro}</p>
          <nav aria-label="Contents" className="my-10 rounded-2xl bg-porcelain-100 p-6 text-sm">
            <ol className="list-decimal space-y-1 pl-5">
              {sections.map((s, i) => (
                <li key={s.h}>
                  <a href={`#s${i + 1}`}>{s.h}</a>
                </li>
              ))}
            </ol>
          </nav>
          {sections.map((s, i) => (
            <section key={s.h} id={`s${i + 1}`} className="scroll-mt-28">
              <h2>
                {i + 1}. {s.h}
              </h2>
              {s.body}
            </section>
          ))}
          <p className="mt-12 rounded-2xl border border-ink-900/[0.07] p-6 text-sm">
            This document is provided as a template aligned with the Digital Personal Data Protection Act, 2023, the IT (Reasonable Security Practices) Rules, 2011 and the Telemedicine Practice Guidelines, 2020. Have it reviewed by legal counsel before publication.
          </p>
        </div>
      </div>
    </article>
  );
}
