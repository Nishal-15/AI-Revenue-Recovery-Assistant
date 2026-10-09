import { VisitRequestForm } from '@/components/portal/visit-request-form';

/**
 * Patient booking: choose a day and morning / afternoon / evening. The clinic
 * confirms the exact time or offers alternatives; the patient is notified either way.
 */
export default function PortalBookPage() {
  return (
    <>
      <h1 className="text-4xl text-ink-900">Request a visit</h1>
      <p className="mt-2 mb-8 max-w-2xl text-ink-500">Tell us the day and time of day that suit you. Our team will confirm the exact time — usually within a few working hours.</p>
      <VisitRequestForm />
    </>
  );
}
