'use client';

import { Download, Eye, FileText, Lock } from 'lucide-react';
import { useState } from 'react';
import { Viewer } from '@/components/admin/patient-files';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { ApiError, fetchBlob } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { MyDocumentDTO } from '@/lib/api/types';
import { fmtDate } from '@/lib/utils';

const viewable = (mime: string) => mime.startsWith('image/') || mime === 'application/pdf';

/** The signed-in patient's documents that the clinic has released to them. */
export default function MyDocuments() {
  const q = useApiQuery<MyDocumentDTO[]>(['me', 'documents'], '/me/documents');
  const [open, setOpen] = useState<MyDocumentDTO>();
  const [error, setError] = useState<string>();

  async function download(d: MyDocumentDTO) {
    setError(undefined);
    try {
      const blob = await fetchBlob(`/me/documents/${d.id}/content?download=1`);
      const url = URL.createObjectURL(blob);
      Object.assign(document.createElement('a'), { href: url, download: d.fileName }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Download failed');
    }
  }

  return (
    <>
      <h1 className="text-4xl text-ink-900">My documents</h1>
      <p className="mt-2 mb-8 max-w-2xl text-ink-500">X-rays, reports and other documents your clinic has shared with you. Only you can see them.</p>
      {error && <p className="mb-4 text-sm text-danger">{error}</p>}
      {q.isLoading && <Skeleton className="h-48 rounded-2xl" />}
      {q.data?.length === 0 && (
        <Card className="p-8">
          <EmptyState icon={<Lock className="size-6" />} title="No documents shared yet" description="When your doctor shares an X-ray, report or other document, it will appear here." />
        </Card>
      )}
      {!!q.data?.length && (
        <Card className="divide-y divide-ink-900/[0.05]">
          {q.data.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center gap-3 p-4">
              <FileText className="size-5 shrink-0 text-champagne-700" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-ink-900">{d.fileName}</p>
                <p className="text-xs text-ink-400">
                  {fmtDate(d.createdAt)} · {(d.sizeBytes / 1024 / 1024).toFixed(1)} MB{d.description ? ` · ${d.description}` : ''}
                </p>
              </div>
              <Badge tone="neutral">{d.kindLabel}</Badge>
              {viewable(d.mimeType) && (
                <Button size="sm" variant="outline" onClick={() => setOpen(d)}>
                  <Eye /> View
                </Button>
              )}
              <Button size="sm" variant="ink" onClick={() => void download(d)}>
                <Download /> Download
              </Button>
            </div>
          ))}
        </Card>
      )}
      {open && <Viewer path={`/me/documents/${open.id}/content`} file={open} onClose={() => setOpen(undefined)} />}
    </>
  );
}
