'use client';

import { FILE_KIND_LABELS, MAX_UPLOAD_BYTES, UPLOADABLE_FILE_KINDS } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileImage, FileText, FlaskConical, Lock, ScanLine, Upload, XCircle } from 'lucide-react';
import { useRef, useState } from 'react';
import { PatientPicker } from '@/components/admin/patient-picker';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/primitives';
import { ApiError, uploadForm } from '@/lib/api/client';
import type { PatientSummary } from '@/lib/api/types';
import { cn } from '@/lib/utils';

type Kind = (typeof UPLOADABLE_FILE_KINDS)[number];
const KIND_ICON: Record<Kind, typeof FileText> = { XRAY: ScanLine, REPORT: FlaskConical, OTHER: FileText, INTRAORAL_PHOTO: FileImage };
const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf,application/dicom,.dcm';

interface Item {
  key: string;
  name: string;
  size: number;
  status: 'uploading' | 'done' | 'error';
  message?: string;
}

/**
 * Upload X-rays, lab reports, patient records and clinical photos.
 * Used by Nurse, Doctor and Super Admin. After upload the uploader only sees a receipt;
 * opening files is limited to Doctor and Super Admin (enforced by the API).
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

  async function upload(files: FileList | File[]) {
    if (!patient) return;
    for (const file of Array.from(files)) {
      const key = `${file.name}-${file.size}-${Date.now()}-${Math.random()}`;
      if (file.size > MAX_UPLOAD_BYTES) {
        setItems((xs) => [{ key, name: file.name, size: file.size, status: 'error', message: `Larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB` }, ...xs]);
        continue;
      }
      setItems((xs) => [{ key, name: file.name, size: file.size, status: 'uploading' }, ...xs]);
      const form = new FormData();
      form.append('patientId', patient.id);
      form.append('kind', kind);
      if (description.trim()) form.append('description', description.trim());
      form.append('file', file);
      try {
        await uploadForm('/files', form);
        setItems((xs) => xs.map((x) => (x.key === key ? { ...x, status: 'done' } : x)));
      } catch (err) {
        setItems((xs) => xs.map((x) => (x.key === key ? { ...x, status: 'error', message: err instanceof ApiError ? err.message : 'Upload failed' } : x)));
      }
    }
    await qc.invalidateQueries({ queryKey: ['patient-files'] });
  }

  return (
    <div className="space-y-5">
      {!fixedPatient && (
        <Field label="Patient" htmlFor="up-patient">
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

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink-700">Type of file</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup">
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
                className={cn('flex flex-col items-center gap-2 rounded-2xl border p-4 text-sm transition', on ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-900/10 bg-white hover:border-champagne-500')}
              >
                <Icon className={cn('size-6', on ? 'text-champagne-300' : 'text-champagne-700')} aria-hidden />
                {FILE_KIND_LABELS[k]}
              </button>
            );
          })}
        </div>
      </fieldset>

      <Field label="Note (optional)" htmlFor="up-desc" hint="E.g. “OPG before implant”, “CBC report 12 Oct”, tooth numbers">
        <Input id="up-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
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
        <p className="mt-3 text-ink-800">{patient ? 'Drag files here, or' : 'Choose a patient first'}</p>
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
        <ul className="divide-y divide-ink-900/[0.05] rounded-2xl border border-ink-900/[0.06] bg-white">
          {items.map((i) => (
            <li key={i.key} className="flex items-center gap-3 px-4 py-3 text-sm">
              {i.status === 'done' && <CheckCircle2 className="size-5 shrink-0 text-[#006300]" aria-label="Uploaded" />}
              {i.status === 'error' && <XCircle className="size-5 shrink-0 text-danger" aria-label="Failed" />}
              {i.status === 'uploading' && <span className="size-5 shrink-0 animate-spin rounded-full border-2 border-champagne-500 border-t-transparent" aria-label="Uploading" />}
              <span className="min-w-0 flex-1 truncate text-ink-800">{i.name}</span>
              <span className="text-xs text-ink-400">{(i.size / 1024 / 1024).toFixed(1)} MB</span>
              <span className={cn('text-xs', i.status === 'error' ? 'text-danger' : 'text-ink-500')}>{i.status === 'done' ? `Saved as ${FILE_KIND_LABELS[kind]}` : i.status === 'error' ? i.message : 'Uploading…'}</span>
            </li>
          ))}
        </ul>
      )}

      {!canView && (
        <p className="flex items-start gap-2 rounded-xl bg-porcelain-100 p-3 text-xs text-ink-500">
          <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          Uploaded files go straight into the patient’s record. Only doctors and the Super Admin can open or download them.
        </p>
      )}
    </div>
  );
}
