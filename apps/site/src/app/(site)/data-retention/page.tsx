import { LegalPage } from '@/components/site/legal';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: 'Data retention policy', description: 'How long äesthetiq foundation keeps clinical, billing, communication and security records, and how they are disposed of.', path: '/data-retention' });

const ROWS = [
  ['Clinical records (notes, charts, plans, prescriptions, imaging)', '10 years after the last visit (minimum 3 years under Dental Council guidance; longer for minors — until age 21 or 10 years, whichever is later)', 'Reviewed by an administrator, then securely destroyed or anonymised'],
  ['Signed consent forms', 'Same as the clinical record they relate to', 'Destroyed with the record'],
  ['Invoices and payment records', '8 years from the end of the financial year (GST and Income-tax requirements)', 'Securely deleted'],
  ['Appointment history', 'Same as clinical records', 'Destroyed with the record'],
  ['Notification content (WhatsApp/SMS/email)', 'Content redacted after 13 months; delivery status kept with the appointment', 'Automated redaction'],
  ['AI concierge transcripts', '90 days', 'Automated deletion'],
  ['Login sessions and reset tokens', '30 days after expiry', 'Automated deletion'],
  ['Security audit logs', '7 years, append-only', 'Archived to write-once storage, then deleted'],
  ['Backups', '35-day point-in-time recovery; monthly snapshots for 12 months', 'Expired by lifecycle policy'],
  ['Marketing consent & preferences', 'Until withdrawn, plus 2 years as proof of consent', 'Deleted'],
];

export default function RetentionPage() {
  return (
    <LegalPage
      title="Data retention policy"
      updated="8 October 2026"
      intro="We keep personal data only for as long as we need it for care, legal obligations and safety — and dispose of it securely afterwards. Automated jobs enforce the timelines below; clinical records are never deleted automatically and always pass an administrator’s documented review."
      sections={[
        {
          h: 'Retention schedule',
          body: (
            <div className="not-prose overflow-x-auto rounded-2xl border border-ink-900/[0.07]">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="bg-porcelain-100 text-ink-800">
                  <tr>
                    <th className="p-4 font-semibold">Record</th>
                    <th className="p-4 font-semibold">Retention</th>
                    <th className="p-4 font-semibold">Disposal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-900/[0.06] text-ink-600">
                  {ROWS.map(([a, b, c]) => (
                    <tr key={a}>
                      <td className="p-4 font-medium text-ink-800">{a}</td>
                      <td className="p-4">{b}</td>
                      <td className="p-4">{c}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ),
        },
        { h: 'Legal holds', body: <p>Retention is suspended for records subject to a legal claim, regulatory inquiry or complaint until it is resolved.</p> },
        { h: 'Erasure requests', body: <p>You can request erasure from the patient portal. We delete data we are not legally required to keep within 30 days and explain what must be retained and for how long.</p> },
        { h: 'Secure disposal', body: <p>Electronic records are deleted from primary storage and expire from backups under lifecycle policies; encryption keys for retired datasets are scheduled for deletion. Paper records, if any, are cross-cut shredded.</p> },
      ]}
    />
  );
}
