'use client';

import { FILE_KIND_LABELS, MAX_UPLOAD_BYTES, UPLOAD_DELETE_WINDOW_HOURS, UPLOADABLE_FILE_KINDS } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ClipboardList, FileImage, FileSignature, FileText, FlaskConical, Lock, NotebookPen, Pill, Radiation, ScanLine, Trash2, Upload, XCircle } from 'lucide-react';
import { useRef, useState } from 'react';
import { PatientPicker } from '@/components/admin/patient-picker';
import { Badge } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/primitives';
import { api, ApiError, uploadForm } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { PatientSummary, UploadReceiptDTO } from '@/lib/api/types';
import { cn, fmtDateTime } from '@/lib/utils';

type Kind = (typeof UPLOADABLE_FILE_KINDS)[number];
const KIND_ICON: Record<Kind, typeof FileText> = {
  XRAY: ScanLine,
  RADIOLOGY: Radiation,
  REPORT: FlaskConical,
  CASE_SHEET: ClipboardList,
  TREATMENT_RECORD: NotebookPen,
  PRESCRIPTION: Pill,
  CONSENT: FileSignature,
  INTRAORAL_PHOTO: FileImage,
  OTHER: FileText,
};
const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf,application/dicom,.dcm';

interface Item {
  key: string;
  name: string;
  size: number;
  kind: Kind;
  status: 'uploading' | 'done' | 'error' | 'deleted';
  message?: string;
  /** The stored file, once the API has confirmed it (absent when it can no longer be deleted). */
  fileId?: string;
}

/**
 * Upload workflow for X-rays, lab reports, case sheets and other clinical documents.
 * Nurse / Doctor / Super Admin. A success tick appears only after the API has stored,
 * checked and recorded the file. Each file carries a one-time upload key, so a retry or
 * double click can never create a duplicate record. Opening files is a separate permission
 * (Doctor / Super Admin) enforced by the API.
 */
export function FileUploader({ patient: fixedPatient, canView, identify }: { patient?: PatientSummary; canView: boolean; identify?: boolean }) {
  const qc = useQueryClient();
  const [patient, setPatient] = useState<PatientSummary | undefined>(fixedPatient);
  const [kind, setKind] = useState<Kind>('XRAY');
  const [description, setDescription] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = items.some((i) => i.status === 'uploading');
  const recent = useApiQuery<UploadReceiptDTO[]>(['my-uploads', patient?.id], patient && !canView ? `/files/uploads/mine?patientId=${patient.id}` : null);

  async function upload(files: FileList | File[]) {
    if (!patient) return;
    for (const file of Array.from(files)) {
      const key = crypto.randomUUID();
      if (file.size > MAX_UPLOAD_BYTES) {
        setItems((xs) => [{ key, name: file.name, size: file.size, kind, status: 'error', message: `Larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB` }, ...xs]);
        continue;
      }
      setItems((xs) => [{ key, name: file.name, size: file.size, kind, status: 'uploading' }, ...xs]);
      const form = new FormData();
      form.append('patientId', patient.id);
      form.append('kind', kind);
      form.append('uploadKey', key);
      if (description.trim()) form.append('description', description.trim());
      form.append('file', file);
      try {
        const receipt = await uploadForm<UploadReceiptDTO>('/files', form);
        setItems((xs) => xs.map((x) => (x.key === key ? { ...x, status: 'done', fileId: receipt.canDelete === false ? undefined : receipt.id } : x)));
      } catch (err) {
        setItems((xs) => xs.map((x) => (x.key === key ? { ...x, status: 'error', message: err instanceof ApiError ? err.message : 'Upload failed — nothing was saved. Please try again.' } : x)));
      }
    }
    await Promise.all([qc.invalidateQueries({ queryKey: ['patient-files'] }), qc.invalidateQueries({ queryKey: ['my-uploads'] })]);
  }

  return (
    <div className="space-y-5">
      {!fixedPatient && (
        <Field label="1 · Patient" htmlFor="up-patient" hint="Search by name, Patient ID or phone.">
          <PatientPicker
            identify={identify}
            id="up-patient"
            value={patient}
            onChange={(p) => {
              setPatient(p);
              setItems([]);
            }}
          />
        </Field>
      )}
      <fieldset disabled={!patient} className={cn(!patient && 'opacity-50')}>
        <legend className="mb-2 text-sm font-medium text-ink-700">{fixedPatient ? 'Document type' : '2 · Document type'}</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup">
          {UPLOADABLE_FILE_KINDS.map((k) => {
            const Icon = KIND_ICON[k];
            const on = k === kind;
            return (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setKind(k)}
                className={cn('flex items-center gap-2 rounded-2xl border p-3 text-left text-sm transition', on ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-900/10 bg-white hover:border-champagne-500')}
              >
                <Icon className={cn('size-5 shrink-0', on ? 'text-champagne-300' : 'text-champagne-700')} aria-hidden />
                {FILE_KIND_LABELS[k]}
              </button>
            );
          })}
        </div>
      </fieldset>

      <Field label="Note (optional)" htmlFor="up-desc" hint="E.g. “OPG before implant”, “CBC report 12 Oct”, tooth numbers">
        <Input id="up-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} disabled={!patient} />
      </Field>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          if (patient && e.dataTransfer.files.length) void upload(e.dataTransfer.files);
        }}
        className={cn('rounded-3xl border-2 border-dashed p-8 text-center transition', drag ? 'border-champagne-500 bg-champagne-200/30' : 'border-ink-900/15 bg-porcelain-50', !patient && 'opacity-50')}
      >
        <Upload className="mx-auto size-8 text-champagne-700" aria-hidden />
        <p className="mt-3 text-ink-800">{!patient ? 'Choose a patient first' : 'Drag files here, or'}</p>
        <Button type="button" variant="ink" className="mt-3" disabled={!patient || busy} onClick={() => input.current?.click()}>
          Choose files
        </Button>
        <p className="mt-3 text-xs text-ink-400">JPG, PNG, WebP, PDF or DICOM · up to {MAX_UPLOAD_BYTES / 1024 / 1024} MB each · several at once</p>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) void upload(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {items.length > 0 && (
        <ul className="divide-y divide-ink-900/[0.05] rounded-2xl border border-ink-900/[0.06] bg-white" aria-live="polite">
          {items.map((i) => (
            <li key={i.key} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              {i.status === 'done' && <CheckCircle2 className="size-5 shrink-0 text-[#006300]" aria-label="Uploaded" />}
              {i.status === 'error' && <XCircle className="size-5 shrink-0 text-danger" aria-label="Failed" />}
              {i.status === 'uploading' && <span className="size-5 shrink-0 animate-spin rounded-full border-2 border-champagne-500 border-t-transparent" aria-label="Uploading" />}
              {i.status === 'deleted' && <Trash2 className="size-5 shrink-0 text-ink-400" aria-label="Deleted" />}
              <span className={cn('min-w-0 flex-1 truncate', i.status === 'deleted' ? 'text-ink-400 line-through' : 'text-ink-800')}>{i.name}</span>
              <span className="text-xs text-ink-400">{(i.size / 1024 / 1024).toFixed(1)} MB</span>
              <span className={cn('text-xs', i.status === 'error' ? 'text-danger' : 'text-ink-500')}>
                {i.status === 'done'
                  ? `Saved as ${FILE_KIND_LABELS[i.kind]}${canView ? '' : ' — available to doctors'}`
                  : i.status === 'error'
                    ? i.message
                    : i.status === 'deleted'
                      ? 'Deleted'
                      : 'Uploading and checking…'}
              </span>
              {i.status === 'done' && i.fileId && (
                <DeleteUploadButton
                  fileId={i.fileId}
                  fileName={i.name}
                  onDeleted={() => setItems((xs) => xs.map((x) => (x.key === i.key ? { ...x, status: 'deleted' } : x)))}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      {!canView && patient && (
        <div>
          <h3 className="mb-2 text-sm font-medium text-ink-700">Your uploads for this patient (last 30 days)</h3>
          {recent.data?.length === 0 && <p className="text-xs text-ink-400">None yet.</p>}
          <ul className="divide-y divide-ink-900/[0.05] rounded-2xl border border-ink-900/[0.06] bg-white text-sm">
            {recent.data?.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <span className="min-w-0 flex-1 truncate text-ink-800">{r.fileName}</span>
                <Badge tone="neutral">{FILE_KIND_LABELS[r.kind]}</Badge>
                <span className="text-xs text-ink-400">{fmtDateTime(r.createdAt)}</span>
                <span className="text-xs text-[#006300]">{r.scanStatus === 'CLEAN' ? 'Stored' : r.scanStatus}</span>
                {r.canDelete && (
                  <DeleteUploadButton
                    fileId={r.id}
                    fileName={r.fileName}
                    onDeleted={() => setItems((xs) => xs.map((x) => (x.fileId === r.id ? { ...x, status: 'deleted' } : x)))}
                  />
                )}
              </li>
            ))}
          </ul>
          <p className="mt-3 flex items-start gap-2 rounded-xl bg-porcelain-100 p-3 text-xs text-ink-500">
            <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            You can confirm what was uploaded, but not open or download it. Doctors and the Super Admin review the documents. Uploaded the
            wrong file? You can delete it within {UPLOAD_DELETE_WINDOW_HOURS} hours.
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * Two-step delete for the uploader's own recent upload ("Delete" → "Delete file?" Delete / Keep).
 * The API enforces who and how long; after that, a doctor or the Super Admin archives instead.
 */
export function DeleteUploadButton({ fileId, fileName, onDeleted }: { fileId: string; fileName: string; onDeleted?: () => void }) {
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function remove() {
    setBusy(true);
    setError(undefined);
    try {
      await api.del(`/files/${fileId}`);
      onDeleted?.();
      setConfirming(false);
      await Promise.all([qc.invalidateQueries({ queryKey: ['patient-files'] }), qc.invalidateQueries({ queryKey: ['my-uploads'] })]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete the file');
    } finally {
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} aria-label={`Delete ${fileName}`} title="Delete">
        <Trash2 />
      </Button>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2" role="group" aria-label={`Delete ${fileName}?`}>
      <span className="text-xs text-ink-600">Delete file?</span>
      <Button size="sm" variant="danger" loading={busy} onClick={() => void remove()}>
        Delete
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
        Keep
      </Button>
      {error && (
        <span className="w-full text-xs text-danger" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
