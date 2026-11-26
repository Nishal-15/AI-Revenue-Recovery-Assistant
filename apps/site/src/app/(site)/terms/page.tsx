import { LegalPage } from '@/components/site/legal';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: 'Terms of use', description: 'Terms for using the äesthetiq foundation website, online booking, AI concierge and patient portal.', path: '/terms' });

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of use"
      updated="8 October 2026"
      intro="These terms govern your use of our website, online booking, AI concierge and patient portal. By using them you agree to these terms."
      sections={[
        { h: 'Not a substitute for clinical advice', body: <p>Website content and the AI concierge provide general information only. They do not diagnose or replace an examination by a dentist. In an emergency, call our emergency line or go to the nearest hospital.</p> },
        { h: 'Online bookings', body: <p>Online bookings are requests until confirmed by our team. We may propose another time if the requested slot cannot be honoured. Please give at least 24 hours’ notice to cancel or reschedule; changes within 4 hours must be made by phone.</p> },
        { h: 'Fees and payments', body: <p>Prices shown are indicative starting fees. Your final fee is confirmed in a written treatment plan. GST is charged only where applicable. EMI plans are subject to approval and their own terms.</p> },
        { h: 'Patient portal accounts', body: <p>Keep your credentials confidential. You are responsible for activity under your account. Tell us immediately if you suspect unauthorised access.</p> },
        { h: 'Acceptable use', body: <p>Do not attempt to access other people’s data, probe or disrupt our systems, or upload malicious files. Uploaded files are scanned and blocked if unsafe.</p> },
        { h: 'Governing law', body: <p>These terms are governed by the laws of India; courts at Chennai have exclusive jurisdiction.</p> },
      ]}
    />
  );
}
