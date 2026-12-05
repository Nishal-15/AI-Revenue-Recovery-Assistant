'use client';

import { can } from '@aesthetiq/shared';
import { FileUploader } from '@/components/admin/file-uploader';
import { PageTitle } from '@/components/admin/shell';
import { Card, EmptyState } from '@/components/ui/primitives';
import { useAuth } from '@/stores/auth-store';

/** Upload X-rays, lab reports, patient records and photos (Super Admin, Doctor, Nurse). */
export default function UploadFilesPage() {
  const role = useAuth((s) => s.user!.role);
  if (!can(role, 'file:upload')) return <EmptyState title="Not permitted" description="Your role can’t upload patient files." />;
  return (
    <>
      <PageTitle
        title="Upload patient files"
        subtitle={
          can(role, 'file:read')
            ? 'Add X-rays, lab reports, records and clinical photos. Open them from the patient’s record under “Files”.'
            : 'Add X-rays, lab reports, records and clinical photos to a patient’s record.'
        }
      />
      <Card className="max-w-3xl p-6">
        <FileUploader canView={can(role, 'file:read')} />
      </Card>
    </>
  );
}
