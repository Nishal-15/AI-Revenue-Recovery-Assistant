'use client';

import { FILE_KIND_LABELS, UPLOADABLE_FILE_KINDS } from '@aesthetiq/shared';
import { Download, Eye, FileText } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, EmptyState, Skeleton } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/radix';
import { ApiError, fetchBlob } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { PatientFileDTO } from '@/lib/api/types';
import { cn, fmtDateTime } from '@/lib/utils';

const viewable = (mime: string) => mime.startsWith('image/') || mime === 'application/pdf';

/** A patient's X-rays, lab reports, records and photos — Doctor and Super Admin only. */
export function PatientFiles({ patientId }: { patientId: string }) {
  const [kind, setKind] = useState<string>('');
  const q = useApiQuery<PatientFileDTO[]>(['patient-files', patientId, kind], `/files?patientId=${patientId}${kind ? `&kind=${kind}` : ''}`);
  const [open, setOpen] = useState<PatientFileDTO>();
  const [error, setError] = useState<string>();

  async function download(f: PatientFileDTO) {
    setError(undefined);
    try {
      const blob = await fetchBlob(`/files/${f.id}/content?download=1`);
      const url = URL.createObjectURL(blob);
      Object.assign(document.createElement('a'), { href: url, download: f.fileName }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Download failed');
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        {['', ...UPLOADABLE_FILE_KINDS].map((k) => (
          <button
            key={k || 'all'}
            type="button"
            onClick={() => setKind(k)}
            className={cn('rounded-full border px-3 py-1 text-sm', kind === k ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-900/15 bg-white text-ink-600 hover:bg-porcelain-50')}
          >
            {k ? FILE_KIND_LABELS[k as keyof typeof FILE_KIND_LABELS] : 'All'}
          </button>
        ))}
      </div>
      {error && <p className="mb-3 text-sm text-danger">{error}</p>}
      {q.isLoading && <Skeleton className="h-32" />}
      {q.error && <p className="text-sm text-danger">{q.error.message}</p>}
      {q.data?.length === 0 && <EmptyState title="No files yet" description="X-rays, lab reports and photos uploaded by the team appear here." />}
      <ul className="divide-y divide-ink-900/[0.05]">
        {q.data?.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-3 py-3">
            <FileText className="size-5 text-champagne-700" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink-900">{f.fileName}</p>
              <p className="text-xs text-ink-400">
                {fmtDateTime(f.createdAt)} · {(f.sizeBytes / 1024 / 1024).toFixed(1)} MB{f.description ? ` · ${f.description}` : ''}
              </p>
            </div>
            <Badge tone="neutral">{FILE_KIND_LABELS[f.kind]}</Badge>
            {viewable(f.mimeType) && (
              <Button size="sm" variant="outline" onClick={() => setOpen(f)}>
                <Eye /> View
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => void download(f)} aria-label={`Download ${f.fileName}`}>
              <Download />
            </Button>
          </li>
        ))}
      </ul>
      {open && <Viewer file={open} onClose={() => setOpen(undefined)} />}
    </div>
  );
}

function Viewer({ file, onClose }: { file: PatientFileDTO; onClose: () => void }) {
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let created: string | undefined;
    fetchBlob(`/files/${file.id}/content`)
      .then((b) => {
        created = URL.createObjectURL(b);
        setUrl(created);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not open the file'));
    return () => {
      if (created) URL.revokeObjectURL(created);
    };
  }, [file.id]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl" title={file.fileName} description={`${FILE_KIND_LABELS[file.kind]} · ${fmtDateTime(file.createdAt)}${file.description ? ` · ${file.description}` : ''}`}>
        {error && <p className="text-sm text-danger">{error}</p>}
        {!url && !error && <Skeleton className="h-96" />}
        {url && file.mimeType.startsWith('image/') && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={file.description || file.fileName} className="mx-auto max-h-[70vh] rounded-xl bg-ink-950 object-contain" />
        )}
        {url && file.mimeType === 'application/pdf' && <iframe src={url} title={file.fileName} className="h-[70vh] w-full rounded-xl border border-ink-900/10" />}
      </DialogContent>
    </Dialog>
  );
}
