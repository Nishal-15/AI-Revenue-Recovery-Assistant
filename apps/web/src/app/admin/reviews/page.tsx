'use client';

import { PageTitle } from '@/components/admin/shell';
import { ReviewsBoard } from '@/components/admin/reviews-board';

/** Follow-up reviews across the clinic (Super Admin, Clinic Admin). Doctors and nurses reuse this page. */
export default function ReviewsPage() {
  return (
    <>
      <PageTitle title="Reviews" subtitle="Follow-up review dates for patients. Patients see a review once a doctor is assigned, and choose when to be reminded." />
      <ReviewsBoard />
    </>
  );
}
