'use client';

import { can, FILE_KIND_LABELS, UPLOADABLE_FILE_KINDS } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Archive, Download, Eye, EyeOff, FileText, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, EmptyState, Skeleton, Textarea } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/radix';
import { api, ApiError, fetchBlob } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { PatientFileDTO } from '@/lib/api/types';
import { cn, fmtDateTime, titleCase } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

const viewable = (mime: string) => mime.startsWith('image/') || mime === 'application/pdf';
const typeLabel = (mime: string) => ({ 'application/pdf': 'PDF', 'image/jpeg': 'JPG', 'image/png': 'PNG', 'image/webp': 'WebP', 'application/dicom': 'DICOM' })[mime] ?? mime;

/**
 * A patient's document collection — Super Admin and Doctor only (enforced by the API).
 * View, download, release to the patient portal, archive (never hard delete).
 */
export function PatientFiles({ patientId }: { patientId: string }) {
  const role = useAuth((s) => s.user!.role);
  const qc = useQueryClient();
  const [kind, setKind] = useState<string>('');
  const [showArchived, setShowArchived] = useState(false);
  const q = useApiQuery<PatientFileDTO[]>(['patient-files', patientId, kind, showArchived], `/files?patientId=${patientId}${kind ? `&kind=${kind}` : ''}${showArchived ? '&includeArchived=true' : ''}`);
  const [open, setOpen] = useState<PatientFileDTO>();
  const [archiving, setArchiving] = useState<PatientFileDTO>();
  const [error, setError] = useState<string>();
  const canRelease = can(role, 'document:release');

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
  async function release(f: PatientFileDTO, value: boolean) {
    if (value && !confirm(`Release “${f.fileName}” to the patient's portal? The patient will be able to view and download it.`)) return;
    setError(undefined);
    try {
      await api.post(`/files/${f.id}/release`, { release: value });
      await qc.invalidateQueries({ queryKey: ['patient-files'] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update');
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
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
        <label className="ml-auto flex items-center gap-2 text-xs text-ink-500">
          <input type="checkbox" className="size-4 accent-ink-900" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
        </label>
      </div>
      {error && <p className="mb-3 text-sm text-danger">{error}</p>}
      {q.isLoading && <Skeleton className="h-32" />}
      {q.error && <p className="text-sm text-danger">{q.error.message}</p>}
      {q.data?.length === 0 && <EmptyState title="No documents yet" description="X-rays, lab reports and case sheets uploaded by the team appear here." />}
      <ul className="divide-y divide-ink-900/[0.05]">
        {q.data?.map((f) => (
          <li key={f.id} className={cn('flex flex-wrap items-center gap-3 py-3', f.archivedAt && 'opacity-60')}>
            <FileText className="size-5 shrink-0 text-champagne-700" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink-900">{f.fileName}</p>
              <p className="text-xs text-ink-400">
                {FILE_KIND_LABELS[f.kind]} · {typeLabel(f.mimeType)} · {(f.sizeBytes / 1024 / 1024).toFixed(2)} MB · {fmtDateTime(f.createdAt)}
                {f.uploadedBy && ` · by ${f.uploadedBy.firstName} ${f.uploadedBy.lastName} (${titleCase(f.uploadedBy.role)})`}
              </p>
              {f.description && <p className="text-xs text-ink-500">{f.description}</p>}
              {f.archivedAt && <p className="text-xs text-ink-500">Archived {fmtDateTime(f.archivedAt)}{f.archiveReason ? ` — ${f.archiveReason}` : ''}</p>}
            </div>
            {f.archivedAt ? <Badge tone="neutral">Archived</Badge> : f.visibleToPatient ? <Badge tone="success">Released to patient</Badge> : <Badge tone="neutral">Clinic only</Badge>}
            {viewable(f.mimeType) && (
              <Button size="sm" variant="outline" onClick={() => setOpen(f)}>
                <Eye /> View
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => void download(f)} aria-label={`Download ${f.fileName}`}>
              <Download />
            </Button>
            {canRelease && !f.archivedAt && (
              <>
                {f.visibleToPatient ? (
                  <Button size="sm" variant="ghost" onClick={() => void release(f, false)} title="Withdraw from the patient portal">
                    <EyeOff /> Withdraw
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => void release(f, true)} title="Release to the patient portal">
                    <Send /> Release
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => setArchiving(f)} aria-label={`Archive ${f.fileName}`}>
                  <Archive />
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      {open && <Viewer path={`/files/${open.id}/content`} file={open} onClose={() => setOpen(undefined)} />}
      {archiving && <ArchiveDialog file={archiving} onClose={() => setArchiving(undefined)} />}
    </div>
  );
}

function ArchiveDialog({ file, onClose }: { file: PatientFileDTO; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Archive document" description={`“${file.fileName}” will be hidden from the record and the patient portal. It is kept for the retention period and is not deleted.`}>
        <label htmlFor="archive-reason" className="text-sm font-medium text-ink-700">
          Reason
        </label>
        <Textarea id="archive-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Uploaded to the wrong patient" />
        {error && <p className="mt-2 text-sm text-danger">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={busy}
            disabled={reason.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              try {
                await api.post(`/files/${file.id}/archive`, { reason: reason.trim() });
                await qc.invalidateQueries({ queryKey: ['patient-files'] });
                onClose();
              } catch (err) {
                setError(err instanceof ApiError ? err.message : 'Could not archive');
              } finally {
                setBusy(false);
              }
            }}
          >
            <Archive /> Archive
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** In-app viewer for images and PDFs fetched with the user's session (never a public URL). */
export function Viewer({ path, file, onClose }: { path: string; file: { fileName: string; mimeType: string; description?: string | null }; onClose: () => void }) {
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let created: string | undefined;
    fetchBlob(path)
      .then((b) => {
        created = URL.createObjectURL(b);
        setUrl(created);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not open the file'));
    return () => {
      if (created) URL.revokeObjectURL(created);
    };
  }, [path]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl" title={file.fileName} description={file.description ?? undefined}>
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
