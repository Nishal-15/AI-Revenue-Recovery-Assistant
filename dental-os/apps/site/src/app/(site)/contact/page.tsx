import { Mail, MapPin, MessageCircle, Phone } from 'lucide-react';
import { ContactForm } from '@/components/site/contact-form';
import { MapFacade } from '@/components/site/widgets';
import { pageMetadata } from '@/lib/seo';
import { site, whatsappLink } from '@/lib/site-config';

export const metadata = pageMetadata({
  title: 'Contact & directions',
  description: `Visit äesthetiq foundation in ${site.address.locality}, ${site.address.city}. Call ${site.phone}, WhatsApp us, or send a message to our concierge team.`,
  path: '/contact',
});

export default function ContactPage() {
  const channels = [
    { Icon: Phone, label: 'Call', value: site.phone, href: site.phoneHref },
    { Icon: MessageCircle, label: 'WhatsApp', value: 'Message our concierge', href: whatsappLink(), external: true },
    { Icon: Mail, label: 'Email', value: site.email, href: `mailto:${site.email}` },
  ];
  return (
    <section className="pt-36 pb-24">
      <div className="container-luxe">
        <p className="eyebrow text-champagne-700">Contact</p>
        <h1 className="mt-4 max-w-3xl text-5xl leading-[1.04] text-ink-900 sm:text-6xl">We’d love to hear from you.</h1>
        <div className="mt-14 grid gap-16 lg:grid-cols-[1fr_1.1fr]">
          <div className="space-y-8">
            <div className="grid gap-3">
              {channels.map(({ Icon, label, value, href, external }) => (
                <a
                  key={label}
                  href={href}
                  {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                  className="flex items-center gap-5 rounded-2xl border border-ink-900/[0.07] bg-white p-5 transition hover:border-champagne-500"
                >
                  <span className="grid size-12 place-items-center rounded-full bg-porcelain-100 text-champagne-700">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <span>
                    <span className="block text-xs font-semibold tracking-widest text-ink-400 uppercase">{label}</span>
                    <span className="text-lg text-ink-900">{value}</span>
                  </span>
                </a>
              ))}
            </div>
            <MapFacade className="h-[24rem]" />
            <address className="flex gap-3 text-ink-600 not-italic">
              <MapPin className="mt-1 size-4 shrink-0 text-champagne-600" aria-hidden />
              <span>
                {site.address.street}, {site.address.locality}, {site.address.city} {site.address.postalCode}
                <br />
                {site.hours.map((h) => `${h.days}: ${h.time}`).join(' · ')}
              </span>
            </address>
          </div>
          <div className="rounded-[2rem] bg-porcelain-100 p-8 sm:p-12">
            <h2 className="text-3xl text-ink-900">Send a message</h2>
            <p className="mt-2 mb-8 text-ink-500">Please don’t include detailed medical information here — we’ll discuss that privately.</p>
            <ContactForm />
          </div>
        </div>
      </div>
    </section>
  );
}
