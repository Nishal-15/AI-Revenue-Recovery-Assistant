import { Suspense } from 'react';
import { BookingWizard } from '@/components/booking/booking-wizard';
import { Skeleton } from '@/components/ui/primitives';
import { QueryProvider } from '@/lib/api/hooks';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  title: 'Book an appointment',
  description: 'Book online in under a minute — choose a treatment, a specialist and a time. Real-time availability with WhatsApp, SMS and email confirmation.',
  path: '/book',
});

export default function BookPage() {
  return (
    <section className="min-h-screen bg-porcelain-50 pt-32 pb-24 sm:pt-40">
      <div className="container-luxe">
        <p className="eyebrow mb-3 text-center text-champagne-700">Online booking</p>
        <h1 className="sr-only">Book an appointment</h1>
        <QueryProvider>
          <Suspense fallback={<Skeleton className="mx-auto h-96 max-w-5xl rounded-3xl" />}>
            <BookingWizard />
          </Suspense>
        </QueryProvider>
      </div>
    </section>
  );
}
