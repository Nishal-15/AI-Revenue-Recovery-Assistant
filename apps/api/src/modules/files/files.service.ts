import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { FILE_KIND_LABELS, MAX_UPLOAD_BYTES } from '@aesthetiq/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma, type FileKind } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { assertPatientAccess } from '../../common/access';
import type { AuthUser } from '../../common/auth-user';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ClamdSession, sniffMime } from './malware-scanner';
import { StorageService } from './storage.service';

/**
 * Patient files: uploaded through the API (content-sniffed, virus-scanned when ClamAV is
 * available, encrypted at rest by StorageService), opened only by roles with file:read.
 */
/** What an uploader sees after uploading: metadata only. */
const RECEIPT = { id: true, kind: true, fileName: true, sizeBytes: true, createdAt: true, scanStatus: true, mimeType: true } satisfies Prisma.MedicalFileSelect;

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  /**
   * Upload through the API (works with both storage drivers). The content is checked by
   * its magic bytes, not its name; only images, PDF and DICOM are accepted. Malware scanning
   * runs when clamd is configured; in production an unscanned upload is refused.
   * The uploader gets a receipt only — nurses can't list or open files afterwards.
   */
  async uploadDirect(
    file: { buffer: Buffer; originalname: string; size: number } | undefined,
    input: { patientId: string; kind: FileKind; description?: string; appointmentId?: string; uploadKey?: string },
    actor: AuthUser,
  ) {
    // A repeated submission (double click, network retry) returns the original receipt.
    if (input.uploadKey) {
      const prior = await this.prisma.medicalFile.findUnique({ where: { uploadKey: input.uploadKey }, select: { ...RECEIPT, uploadedById: true, patientId: true } });
      if (prior) {
        if (prior.uploadedById !== actor.id || prior.patientId !== input.patientId) throw new ConflictException('This upload key was already used');
        const { uploadedById: _u, patientId: _p, ...receipt } = prior;
        return { ...receipt, duplicate: true };
      }
    }
    if (!file?.buffer?.length) throw new BadRequestException('Choose a file to upload');
    if (file.size > MAX_UPLOAD_BYTES) throw new BadRequestException(`Files must be smaller than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`);
    const patient = await this.prisma.patient.findFirst({ where: { id: input.patientId, deletedAt: null }, select: { id: true } });
    if (!patient) throw new NotFoundException('Patient not found');
    const mimeType = sniffMime(file.buffer.subarray(0, 256));
    if (!mimeType) throw new BadRequestException('Only JPG, PNG, WebP, PDF or DICOM files can be uploaded');

    const e = env();
    let scanDetail = 'not scanned: no malware scanner configured (development)';
    if (e.MALWARE_SCAN_MODE === 'clamav' && e.CLAMAV_HOST) {
      let verdict: { clean: boolean; detail: string } | null = null;
      try {
        const clam = new ClamdSession(e.CLAMAV_HOST, e.CLAMAV_PORT, 30_000);
        clam.write(file.buffer);
        verdict = await clam.finish();
      } catch (err) {
        // Scanner configured but not reachable (e.g. ClamAV not running on this PC).
        if (e.NODE_ENV === 'production') {
          this.logger.error(`Malware scanner unreachable at ${e.CLAMAV_HOST}:${e.CLAMAV_PORT}: ${String(err)}`);
          throw new ServiceUnavailableException('The virus scanner is unavailable, so the file was not saved. Please try again shortly or contact your administrator.');
        }
        this.logger.warn(`Malware scanner unreachable at ${e.CLAMAV_HOST}:${e.CLAMAV_PORT} — saving without a scan (development only)`);
      }
      if (!verdict) {
        scanDetail = 'not scanned: malware scanner unreachable (development)';
      } else if (!verdict.clean) {
        await this.audit.record({ actorId: actor.id, actorRole: actor.role, action: 'file.rejected_malware', entityType: 'Patient', entityId: input.patientId, metadata: { detail: verdict.detail } });
        throw new BadRequestException('This file failed our security checks and was not saved');
      } else {
        scanDetail = verdict.detail;
      }
    } else if (e.NODE_ENV === 'production' && e.MALWARE_SCAN_MODE !== 'disabled') {
      throw new ConflictException('File uploads need the malware scanner (CLAMAV_HOST) in production');
    }

    const safeName = file.originalname.replace(/[^\w.\- ]/g, '_').slice(-120) || 'upload';
    const key = `patients/${input.patientId}/${input.kind.toLowerCase()}/${randomUUID()}`;
    // 1) store (encrypted)  2) record. If recording fails, the stored blob is removed — no broken records, no orphans.
    await this.storage.put(key, file.buffer, mimeType);
    let row: { id: string; kind: FileKind; fileName: string; sizeBytes: number; createdAt: Date; scanStatus: string; mimeType: string };
    try {
      row = await this.prisma.medicalFile.create({
        data: {
          patientId: input.patientId,
          appointmentId: input.appointmentId,
          uploadedById: actor.id,
          kind: input.kind,
          fileName: safeName,
          mimeType,
          sizeBytes: file.size,
          sha256: createHash('sha256').update(file.buffer).digest('hex'),
          s3Key: key,
          description: input.description,
          scanStatus: 'CLEAN',
          scannedAt: new Date(),
          scanDetail,
          visibleToPatient: false,
          uploadKey: input.uploadKey,
        },
        select: RECEIPT,
      });
    } catch (err) {
      await this.storage.delete(key).catch(() => undefined);
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002' && input.uploadKey) {
        const prior = await this.prisma.medicalFile.findUniqueOrThrow({ where: { uploadKey: input.uploadKey }, select: RECEIPT });
        return { ...prior, duplicate: true };
      }
      throw err;
    }
    this.events.emit('document.uploaded', { fileId: row.id, patientId: input.patientId, actorId: actor.id, actorRole: actor.role, kind: row.kind });
    return row;
  }

  /**
   * Decrypted content. Staff (Super Admin / Doctor, enforced by the controller) may open any
   * non-deleted document; a patient only their OWN, RELEASED, non-archived documents — the
   * ownership check uses the patient id from the session, never one supplied by the client.
   */
  async content(fileId: string, actor?: AuthUser) {
    const file = await this.prisma.medicalFile.findFirst({
      where: {
        id: fileId,
        deletedAt: null,
        ...(actor?.role === 'PATIENT' ? { patientId: actor.patientId ?? '__none__', visibleToPatient: true, archivedAt: null } : {}),
      },
    });
    if (!file) throw new NotFoundException('File not found');
    if (file.scanStatus !== 'CLEAN') throw new ConflictException('This file is still being checked. Try again in a moment.');
    return { file, body: await this.storage.read(file.s3Key) };
  }

  /** Staff document list for one patient (Super Admin / Doctor — enforced by the controller). */
  async list(patientId: string, actor: AuthUser, kind?: FileKind, includeArchived = false) {
    assertPatientAccess(actor, patientId);
    const rows = await this.prisma.medicalFile.findMany({
      where: { patientId, kind, deletedAt: null, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, patientId: true, kind: true, fileName: true, mimeType: true, sizeBytes: true, scanStatus: true, scanDetail: true, description: true,
        teeth: true, createdAt: true, takenAt: true, appointmentId: true, visibleToPatient: true, releasedAt: true, archivedAt: true, archiveReason: true,
        uploadedBy: { select: { firstName: true, lastName: true, role: true } },
      },
    });
    return rows.map((r) => ({ ...r, storageId: r.id, kindLabel: FILE_KIND_LABELS[r.kind] }));
  }

  /** The signed-in patient's released documents (patient id taken from the session). */
  mine(actor: AuthUser) {
    return this.prisma.medicalFile
      .findMany({
        where: { patientId: actor.patientId ?? '__none__', visibleToPatient: true, archivedAt: null, deletedAt: null, scanStatus: 'CLEAN' },
        orderBy: { createdAt: 'desc' },
        select: { id: true, kind: true, fileName: true, mimeType: true, sizeBytes: true, description: true, createdAt: true, releasedAt: true },
      })
      .then((rows) => rows.map((r) => ({ ...r, kindLabel: FILE_KIND_LABELS[r.kind] })));
  }

  /** Metadata of the files THIS user uploaded for a patient (nurse upload verification — no contents). */
  myUploads(patientId: string, actor: AuthUser) {
    return this.prisma.medicalFile.findMany({
      where: { patientId, uploadedById: actor.id, deletedAt: null, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: RECEIPT,
    });
  }

  /** Release to / withdraw from the patient's portal. */
  async setRelease(fileId: string, release: boolean, actor: AuthUser) {
    const f = await this.prisma.medicalFile.findFirst({ where: { id: fileId, deletedAt: null } });
    if (!f) throw new NotFoundException('Document not found');
    if (f.archivedAt) throw new ConflictException('Archived documents cannot be released');
    if (f.scanStatus !== 'CLEAN') throw new ConflictException('Only documents that passed the security check can be released');
    const updated = await this.prisma.medicalFile.update({
      where: { id: f.id },
      data: release ? { visibleToPatient: true, releasedAt: new Date(), releasedById: actor.id } : { visibleToPatient: false, releasedAt: null, releasedById: null },
      select: { id: true, visibleToPatient: true, releasedAt: true },
    });
    if (release && !f.visibleToPatient) this.events.emit('document.released', { fileId: f.id, patientId: f.patientId, kind: f.kind });
    return updated;
  }

  /** Archive (retention) instead of deleting: hidden from lists and from the patient; contents kept. */
  async archive(fileId: string, reason: string, actor: AuthUser) {
    const res = await this.prisma.medicalFile.updateMany({
      where: { id: fileId, deletedAt: null, archivedAt: null },
      data: { archivedAt: new Date(), archivedById: actor.id, archiveReason: reason, visibleToPatient: false },
    });
    if (!res.count) throw new NotFoundException('Document not found or already archived');
    return { ok: true };
  }

  /** Server-generated documents (prescription PDFs, signed consents) are trusted and marked CLEAN. */
  async storeGenerated(input: { patientId: string; kind: FileKind; fileName: string; body: Buffer; uploadedById: string; appointmentId?: string }) {
    const key = `patients/${input.patientId}/${input.kind.toLowerCase()}/${randomUUID()}-${input.fileName}`;
    await this.storage.put(key, input.body, 'application/pdf');
    return this.prisma.medicalFile.create({
      data: {
        patientId: input.patientId,
        appointmentId: input.appointmentId,
        uploadedById: input.uploadedById,
        kind: input.kind,
        fileName: input.fileName,
        mimeType: 'application/pdf',
        sizeBytes: input.body.length,
        sha256: createHash('sha256').update(input.body).digest('hex'),
        s3Key: key,
        scanStatus: 'CLEAN',
        scannedAt: new Date(),
        scanDetail: 'server-generated',
        visibleToPatient: true,
        releasedAt: new Date(),
      },
    });
  }
}
