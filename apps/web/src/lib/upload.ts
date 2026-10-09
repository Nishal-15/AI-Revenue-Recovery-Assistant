'use client';

import { ALLOWED_UPLOAD_MIME, MAX_UPLOAD_BYTES } from '@aesthetiq/shared';
import { api, ApiError } from './api/client';

async function sha256(file: File) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Secure clinical upload:
 *  1. compute SHA-256 in the browser
 *  2. ask the API for a presigned POST (size/type locked, SSE-KMS enforced)
 *  3. upload straight to S3
 *  4. confirm → the API verifies size, magic bytes, checksum and runs the malware scan
 */
export async function uploadClinicalFile(input: {
  file: File;
  patientId: string;
  kind: 'XRAY' | 'INTRAORAL_PHOTO' | 'REPORT' | 'PRESCRIPTION' | 'CONSENT' | 'OTHER';
  description?: string;
  teeth?: number[];
}) {
  const mimeType = input.file.name.toLowerCase().endsWith('.dcm') ? 'application/dicom' : input.file.type;
  if (!(ALLOWED_UPLOAD_MIME as readonly string[]).includes(mimeType)) throw new ApiError('Only JPEG, PNG, WebP, PDF or DICOM files are accepted', 400);
  if (input.file.size > MAX_UPLOAD_BYTES) throw new ApiError('Files must be 50 MB or smaller', 400);

  const { fileId, upload } = await api.post<{ fileId: string; upload: { url: string; fields: Record<string, string> } }>('/files/uploads', {
    patientId: input.patientId,
    kind: input.kind,
    fileName: input.file.name,
    mimeType,
    sizeBytes: input.file.size,
    sha256: await sha256(input.file),
    description: input.description,
    teeth: input.teeth ?? [],
  });
  const form = new FormData();
  for (const [k, v] of Object.entries(upload.fields)) form.append(k, v);
  form.append('file', input.file);
  const res = await fetch(upload.url, { method: 'POST', body: form });
  if (!res.ok) throw new ApiError('Upload to secure storage failed', res.status);
  return api.post(`/files/${fileId}/confirm`);
}
