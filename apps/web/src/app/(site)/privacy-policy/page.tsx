import Link from 'next/link';
import { LegalPage } from '@/components/site/legal';
import { pageMetadata } from '@/lib/seo';
import { site } from '@/lib/site-config';

export const metadata = pageMetadata({ title: 'Privacy policy', description: 'How äesthetiq foundation collects, uses, protects and retains your personal and health data.', path: '/privacy-policy' });

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      updated="8 October 2026"
      intro={`${site.legalName} (“we”, “us”) is the data fiduciary for personal data you share with us. We process health information only to provide dental care and to run the clinic responsibly. This policy explains what we collect, why, how it is protected and the choices you have.`}
      sections={[
        {
          h: 'Data we collect',
          body: (
            <ul>
              <li><strong>Identity & contact:</strong> name, date of birth, gender, phone, email, address, emergency contact.</li>
              <li><strong>Health information:</strong> medical and dental history, allergies, medications, examination findings, diagnoses, treatment plans, prescriptions, clinical notes, radiographs (including CBCT) and clinical photographs.</li>
              <li><strong>Billing:</strong> invoices, payments and EMI records. Card and UPI details are handled by our PCI-DSS compliant payment gateway; we never store card numbers.</li>
              <li><strong>Communications:</strong> messages you send us, AI concierge chats, and delivery status of WhatsApp/SMS/email notifications.</li>
              <li><strong>Technical:</strong> IP address, device and browser information, and security logs.</li>
            </ul>
          ),
        },
        {
          h: 'Why we use it (purposes and lawful basis)',
          body: (
            <ul>
              <li>Providing examination, diagnosis and treatment — on the basis of your consent and for medical treatment.</li>
              <li>Scheduling, reminders and confirmations on your chosen channels.</li>
              <li>Billing, GST compliance and accounting obligations.</li>
              <li>Clinical safety, quality improvement and legal record-keeping obligations.</li>
              <li>Marketing communications — only if you separately opt in; you can opt out anytime.</li>
            </ul>
          ),
        },
        {
          h: 'How we protect it',
          body: (
            <ul>
              <li>Encryption in transit (TLS 1.2+) and at rest (AES-256 with managed keys); the most sensitive secrets are additionally encrypted at the application level.</li>
              <li>Role-based access: staff see only what their role requires; clinical staff use two-factor authentication.</li>
              <li>Every access to your record is written to a tamper-evident audit log.</li>
              <li>Uploaded files are malware-scanned before they can be opened; downloads use short-lived links.</li>
              <li>Encrypted backups with point-in-time recovery and a tested disaster-recovery plan.</li>
            </ul>
          ),
        },
        {
          h: 'Sharing',
          body: (
            <p>
              We share data only with service providers acting on our behalf under contract (cloud hosting, messaging, email, payment processing, AI services for the concierge), with laboratories or specialists involved in your care, or where required by law. AI concierge conversations are processed by our AI provider under a data processing agreement and are deleted from our systems after 90 days. We do not sell personal data.
            </p>
          ),
        },
        {
          h: 'Your rights',
          body: (
            <ul>
              <li>Access and download your records from the patient portal at any time.</li>
              <li>Correct inaccurate information.</li>
              <li>Withdraw consent for optional processing (e.g. marketing, photo use) from the portal.</li>
              <li>Request erasure — subject to records we must retain by law (see our <Link href="/data-retention">data-retention policy</Link>).</li>
              <li>Nominate a person to exercise your rights in the event of death or incapacity.</li>
              <li>Raise a grievance with our Grievance Officer, and escalate to the Data Protection Board of India.</li>
            </ul>
          ),
        },
        {
          h: 'Children',
          body: <p>For patients under 18 we process data with verifiable consent of a parent or lawful guardian, and never for tracking, behavioural monitoring or targeted advertising.</p>,
        },
        {
          h: 'Grievance Officer',
          body: (
            <p>
              Grievance Officer, {site.legalName}, {site.address.street}, {site.address.locality}, {site.address.city} {site.address.postalCode}. Email: {site.email}. We acknowledge grievances within 48 hours and resolve them within 30 days.
            </p>
          ),
        },
      ]}
    />
  );
}
