'use client';

import { FileUploader } from '@/components/admin/file-uploader';
import { PageTitle } from '@/components/admin/shell';
import { Card } from '@/components/ui/primitives';

/** Nurse home: identify the patient, upload documents. No viewing or downloading. */
export default function NurseHome() {
  return (
    <>
      <PageTitle title="Upload documents" subtitle="Find the patient, check it’s the right person, choose the document type and upload. Doctors and the Super Admin review the files." />
      <Card className="max-w-3xl p-6">
        <FileUploader canView={false} identify />
      </Card>
    </>
  );
}
