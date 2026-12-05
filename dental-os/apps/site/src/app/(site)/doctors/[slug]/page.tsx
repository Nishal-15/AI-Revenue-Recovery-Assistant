import { Languages, Stethoscope } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DoctorPortrait } from '@/components/site/art';
import { CtaBand, JsonLd } from '@/components/site/sections';
import { Button } from '@/components/ui/button';
import { doctors, getDoctor } from '@/content/clinic';
import { services } from '@/content/services';
import { breadcrumbSchema, pageMetadata, physicianSchema } from '@/lib/seo';

export const dynamicParams = false;
export const generateStaticParams = () => doctors.map((d) => ({ slug: d.slug }));

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const d = getDoctor((await params).slug);
  if (!d) return {};
  return pageMetadata({ title: `${d.name} — ${d.specialization}`, description: d.bio.slice(0, 158), path: `/doctors/${d.slug}` });
}

export default async function DoctorPage({ params }: { params: Promise<{ slug: string }> }) {
  const d = getDoctor((await params).slug);
  if (!d) notFound();
  const offered = services.filter((s) => d.services.includes(s.slug));
  return (
    <>
      <JsonLd data={[physicianSchema(d), breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Doctors', path: '/doctors' }, { name: d.name, path: `/doctors/${d.slug}` }])]} />
      <section className="relative overflow-hidden bg-ink-950 pt-36 pb-24 text-porcelain-50 grain">
        <div className="container-luxe relative grid items-center gap-14 lg:grid-cols-[0.8fr_1.2fr]">
          <div className="mx-auto aspect-[300/380] w-full max-w-sm overflow-hidden rounded-[2rem] shadow-lift ring-1 ring-champagne-500/20">
            <DoctorPortrait name={d.name} color={d.colorHex} />
          </div>
          <div>
            <p className="eyebrow text-champagne-400">{d.specialization}</p>
            <h1 className="mt-4 text-5xl sm:text-6xl lg:text-7xl">{d.name}</h1>
            <p className="mt-4 text-porcelain-200/70">{d.qualifications.join(' · ')}</p>
            <p className="mt-8 font-display text-3xl leading-snug text-champagne-200 italic">“{d.philosophy}”</p>
            <p className="mt-8 max-w-2xl text-lg leading-relaxed text-porcelain-200/80">{d.bio}</p>
            <div className="mt-8 flex flex-wrap gap-x-8 gap-y-3 text-sm text-porcelain-200/75">
              <span className="flex items-center gap-2">
                <Stethoscope className="size-4 text-champagne-400" aria-hidden /> {d.yearsOfExperience} years in practice
              </span>
              <span className="flex items-center gap-2">
                <Languages className="size-4 text-champagne-400" aria-hidden /> {d.languages.join(', ')}
              </span>
            </div>
            <Button asChild variant="gold" size="lg" className="mt-10">
              <Link href={`/book?doctor=${d.slug}`}>Book with {d.title} {d.firstName}</Link>
            </Button>
            <p className="mt-6 text-xs text-porcelain-200/50">Registration no. {d.registrationNumber}</p>
          </div>
        </div>
      </section>
      <section className="py-24">
        <div className="container-luxe grid gap-12 lg:grid-cols-2">
          <div>
            <p className="eyebrow text-champagne-700">Areas of focus</p>
            <ul className="mt-6 space-y-4">
              {d.focus.map((f) => (
                <li key={f} className="border-b border-ink-900/[0.07] pb-4 font-display text-3xl text-ink-900">
                  {f}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="eyebrow text-champagne-700">Treatments with {d.title} {d.displayName}</p>
            <div className="mt-6 grid gap-3">
              {offered.map((s) => (
                <Link key={s.slug} href={`/services/${s.slug}`} className="flex items-center justify-between rounded-2xl bg-porcelain-100 px-6 py-5 transition hover:bg-porcelain-200">
                  <span className="font-medium text-ink-800">{s.name}</span>
                  <span className="text-sm text-ink-400">{s.durationMinutes} min</span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      </section>
      <CtaBand />
    </>
  );
}
