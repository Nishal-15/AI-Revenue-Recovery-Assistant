import { Suspense } from 'react';
import { BookingWizard } from '@/components/booking/booking-wizard';
import { Skeleton } from '@/components/ui/primitives';

/** Patient self-booking: real availability from the API, request lands as PENDING for the clinic to confirm. */
export default function PortalBookPage() {
  return (
    <>
      <h1 className="mb-8 text-4xl text-ink-900">Book an appointment</h1>
      <Suspense fallback={<Skeleton className="h-96 rounded-3xl" />}>
        <BookingWizard />
      </Suspense>
    </>
  );
}
