import Link from 'next/link';
import { DoctorPortrait } from '@/components/site/art';
import { Reveal } from '@/components/site/motion';
import { CtaBand, JsonLd, PageHero } from '@/components/site/sections';
import { doctors } from '@/content/clinic';
import { breadcrumbSchema, pageMetadata, physicianSchema } from '@/lib/seo';

export const metadata = pageMetadata({
  title: 'Meet the doctors',
  description: 'Postgraduate specialists in prosthodontics, implantology, orthodontics, endodontics and paediatric dentistry — one coordinated team in Kilpauk, Chennai.',
  path: '/doctors',
});

export default function DoctorsPage() {
  return (
    <>
      <JsonLd data={[breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Doctors', path: '/doctors' }]), ...doctors.map((d) => physicianSchema(d))]} />
      <PageHero
        eyebrow="Our specialists"
        title={
          <>
            The right expert, <em className="text-gold italic">at every step.</em>
          </>
        }
        intro="Each discipline is led by a postgraduate specialist. Complex cases are planned together, so you benefit from the whole team’s judgement."
      />
      <section className="py-24">
        <div className="container-luxe grid gap-x-8 gap-y-16 sm:grid-cols-2 lg:grid-cols-3">
          {doctors.map((d, i) => (
            <Reveal key={d.slug} delay={(i % 3) * 0.07}>
              <Link href={`/doctors/${d.slug}`} className="group block">
                <div className="aspect-[300/380] overflow-hidden rounded-3xl transition duration-700 group-hover:shadow-lift">
                  <DoctorPortrait name={d.name} color={d.colorHex} className="transition duration-700 group-hover:scale-[1.03]" />
                </div>
                <p className="eyebrow mt-6 text-champagne-700">{d.specialization}</p>
                <h2 className="mt-2 text-3xl text-ink-900">{d.name}</h2>
                <p className="mt-2 text-sm text-ink-500">
                  {d.qualifications.join(' · ')} · {d.yearsOfExperience} years
                </p>
                <p className="mt-4 font-display text-xl text-ink-600 italic">“{d.philosophy}”</p>
              </Link>
            </Reveal>
          ))}
        </div>
      </section>
      <CtaBand />
    </>
  );
}
