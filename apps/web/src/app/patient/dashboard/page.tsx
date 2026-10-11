import { redirect } from 'next/navigation';

/** The patient dashboard lives at /portal; /patient/dashboard is a friendly alias. */
export default function PatientDashboardAlias() {
  redirect('/portal');
}
