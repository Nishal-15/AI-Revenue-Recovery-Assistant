import { Crosshair, Droplets, Frame, Microscope, ScanLine, ShieldCheck, Wand2, Zap } from 'lucide-react';
import { Reveal } from '@/components/site/motion';
import { CtaBand, PageHero } from '@/components/site/sections';
import { technology } from '@/content/clinic';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  title: 'Technology & equipment',
  description: 'CBCT 3D imaging, intraoral scanning, digital smile design, the dental operating microscope, guided implant surgery and hospital-grade sterilisation.',
  path: '/technology',
});

const ICONS = { scan: ScanLine, wand: Wand2, frame: Frame, microscope: Microscope, target: Crosshair, laser: Zap, droplet: Droplets, shield: ShieldCheck } as const;

export default function TechnologyPage() {
  return (
    <>
      <PageHero
        eyebrow="Technology & equipment"
        title={
          <>
            Precision you can <em className="text-gold italic">see.</em>
          </>
        }
        intro="We invest in technology only when it makes treatment safer, more comfortable or more predictable — and we show you what it reveals."
      />
      <section className="py-24">
        <div className="container-luxe grid gap-6 md:grid-cols-2">
          {technology.map((t, i) => {
            const Icon = ICONS[t.icon];
            return (
              <Reveal key={t.name} delay={(i % 2) * 0.07} className="group relative overflow-hidden rounded-3xl bg-ink-950 p-10 text-porcelain-50">
                <div className="absolute -top-24 -right-24 size-64 glow [--glow:rgb(184_147_90/0.20)] transition-[--glow] duration-700 group-hover:[--glow:rgb(184_147_90/0.4)]" aria-hidden />
                <span className="relative grid size-14 place-items-center rounded-2xl bg-white/5 ring-1 ring-white/10">
                  <Icon className="size-6 text-champagne-300" aria-hidden />
                </span>
                <p className="eyebrow relative mt-8 text-champagne-400">{t.benefit}</p>
                <h2 className="relative mt-3 text-4xl">{t.name}</h2>
                <p className="relative mt-4 leading-relaxed text-porcelain-200/75">{t.summary}</p>
              </Reveal>
            );
          })}
        </div>
      </section>
      <CtaBand />
    </>
  );
}
