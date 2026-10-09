'use client';

import { Download, FileArchive, FileText, Image as ImageIcon, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { FileDTO } from '@/lib/api/types';
import { isDemo } from '@/lib/site-config';
import { fmtDate, titleCase } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

export default function MyRecords() {
  const user = useAuth((s) => s.user)!;
  const q = useApiQuery<FileDTO[]>(['me', 'files'], `/files?patientId=${user.patientId}`);
  const [exporting, setExporting] = useState(false);

  async function exportAll() {
    setExporting(true);
    try {
      const data = await api.get<object>('/me/export');
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      Object.assign(document.createElement('a'), { href: url, download: `aesthetiq-records-${user.patientCode}.json` }).click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-4xl text-ink-900">X-rays & records</h1>
          <p className="mt-2 flex items-center gap-2 text-sm text-ink-500">
            <ShieldCheck className="size-4 text-[#006300]" /> Encrypted storage · download links expire after 5 minutes · every access is logged
          </p>
        </div>
        <Button variant="outline" loading={exporting} onClick={exportAll}>
          <FileArchive /> Download all my records
        </Button>
      </div>
      {q.isLoading && <Skeleton className="h-48" />}
      {q.data?.length === 0 && <EmptyState title="No files yet" description="X-rays, photographs and reports shared by your dentist appear here." />}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {q.data?.map((f) => (
          <Card key={f.id} className="flex flex-col p-5">
            <div className="mb-4 grid aspect-[4/3] place-items-center rounded-xl bg-ink-900 text-champagne-300">
              {f.mimeType.startsWith('image/') ? <ImageIcon className="size-10" /> : <FileText className="size-10" />}
            </div>
            <p className="font-medium text-ink-900">{f.description ?? f.fileName}</p>
            <p className="text-xs text-ink-400">
              {titleCase(f.kind)} · {fmtDate(f.createdAt)}
              {f.teeth.length ? ` · tooth ${f.teeth.join(', ')}` : ''}
            </p>
            <Button
              size="sm"
              variant="ink"
              className="mt-4 self-start"
              onClick={async () => {
                const r = await api.get<{ url: string }>(`/files/${f.id}/download`);
                if (!isDemo) window.open(r.url, '_blank', 'noopener');
              }}
            >
              <Download /> Download
            </Button>
          </Card>
        ))}
      </div>
    </>
  );
}
