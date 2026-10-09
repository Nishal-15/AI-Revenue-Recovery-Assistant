import { ConciergeLauncher } from '@/components/ai/concierge-launcher';
import { SiteFooter } from '@/components/site/footer';
import { SiteHeader } from '@/components/site/header';
import { MotionProvider } from '@/components/site/motion';
import { JsonLd } from '@/components/site/sections';
import { WhatsAppFab } from '@/components/site/widgets';
import { dentistSchema } from '@/lib/seo';
import { isDemo } from '@/lib/site-config';

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <MotionProvider>
      <JsonLd data={dentistSchema()} />
      <SiteHeader />
      <main id="main">{children}</main>
      <SiteFooter />
      <WhatsAppFab />
      <ConciergeLauncher />
      {isDemo && (
        <div className="fixed bottom-6 left-5 z-30 hidden rounded-full bg-ink-900/90 px-4 py-2 text-xs text-champagne-200 shadow-lift ring-1 ring-champagne-500/30 backdrop-blur md:block">
          Demo mode · sample data, no real bookings
        </div>
      )}
    </MotionProvider>
  );
}
