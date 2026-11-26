import { redirect } from 'next/navigation';

/** Removed from the patient portal: documents, consent forms and profile are handled by the clinic. */
export default function Removed() {
  redirect('/portal');
}
