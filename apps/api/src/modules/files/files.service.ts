import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { MAX_UPLOAD_BYTES, uploadRequestSchema } from '@aesthetiq/shared';
import type { FileKind } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { assertPatientAccess } from '../../common/access';
import type { AuthUser } from '../../common/auth-user';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { Events } from '../notifications/notifications.constants';
import { NotificationsService } from '../notifications/notifications.service';
import { ClamdSession, sniffMime } from './malware-scanner';
import { StorageService } from './storage.service';

type UploadRequest = z.infer<typeof uploadRequestSchema>;

/**
 * Secure upload pipeline
 *  1. client asks for an upload → row created (scanStatus PENDING) + presigned POST
 *     limited to the declared size/MIME, SSE-KMS enforced
 *  2. browser uploads straight to S3 (API never buffers large DICOMs)
 *  3. client confirms → API verifies size, magic bytes, SHA-256 and streams the
 *     object through ClamAV (or waits for GuardDuty's webhook)
 *  4. only CLEAN files can ever be downloaded, via 5-minute presigned GETs, audited
 */
@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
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
    input: { patientId: string; kind: FileKind; description?: string; appointmentId?: string },
    actor: AuthUser,
  ) {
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
    await this.storage.put(key, file.buffer, mimeType);
    const row = await this.prisma.medicalFile.create({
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
      },
      select: { id: true, kind: true, fileName: true, sizeBytes: true, createdAt: true },
    });
    return row;
  }

  /** Decrypted content for viewing/downloading (Super Admin and Doctor only — enforced by the controller). */
  async content(fileId: string) {
    const file = await this.prisma.medicalFile.findFirst({ where: { id: fileId, deletedAt: null } });
    if (!file) throw new NotFoundException('File not found');
    if (file.scanStatus !== 'CLEAN') throw new ConflictException('This file is still being checked. Try again in a moment.');
    return { file, body: await this.storage.read(file.s3Key) };
  }

  async requestUpload(input: UploadRequest, actor: AuthUser) {
    await this.prisma.patient.findFirstOrThrow({ where: { id: input.patientId, deletedAt: null } });
    const safeName = input.fileName.replace(/[^\w.\- ]/g, '_').slice(-120);
    const key = `patients/${input.patientId}/${input.kind.toLowerCase()}/${randomUUID()}-${safeName}`;
    const file = await this.prisma.medicalFile.create({
      data: {
        patientId: input.patientId,
        appointmentId: input.appointmentId,
        uploadedById: actor.id,
        kind: input.kind,
        fileName: safeName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        sha256: input.sha256,
        s3Key: key,
        description: input.description,
        teeth: input.teeth,
      },
    });
    const post = await this.storage.presignUpload(key, input.mimeType, Math.min(input.sizeBytes, MAX_UPLOAD_BYTES));
    return { fileId: file.id, upload: post };
  }

  async confirmUpload(fileId: string, actor: AuthUser) {
    const file = await this.prisma.medicalFile.findUnique({ where: { id: fileId } });
    if (!file) throw new NotFoundException();
    if (file.uploadedById !== actor.id) throw new ForbiddenException();
    if (file.scanStatus !== 'PENDING') return file;

    const head = await this.storage.head(file.s3Key).catch(() => null);
    if (!head) throw new BadRequestException('Upload not found — please retry');
    if (head.ContentLength !== file.sizeBytes || head.ContentType !== file.mimeType) {
      await this.quarantine(file.id, file.s3Key, 'Size or content type mismatch');
      throw new BadRequestException('The uploaded file did not match its description');
    }

    const mode = env().MALWARE_SCAN_MODE;
    if (mode === 'external') return file; // GuardDuty → POST /files/scan-result

    const verdict = await this.scan(file.s3Key, file.mimeType, file.sha256, mode === 'clamav');
    if (!verdict.clean) {
      await this.quarantine(file.id, file.s3Key, verdict.detail);
      throw new BadRequestException('This file failed our security checks and was discarded');
    }
    const updated = await this.prisma.medicalFile.update({
      where: { id: file.id },
      data: { scanStatus: 'CLEAN', scannedAt: new Date(), scanDetail: verdict.detail },
    });
    if (['REPORT', 'XRAY'].includes(file.kind) && file.visibleToPatient) {
      this.events.emit(Events.ReportShared, { fileId: file.id, patientId: file.patientId });
    }
    return updated;
  }

  private async scan(key: string, declaredMime: string, expectedSha: string, useClam: boolean) {
    const e = env();
    const stream = await this.storage.stream(key);
    const hash = createHash('sha256');
    const clam = useClam && e.CLAMAV_HOST ? new ClamdSession(e.CLAMAV_HOST, e.CLAMAV_PORT) : null;
    if (useClam && !clam) throw new ConflictException('Malware scanner not configured');
    let head = Buffer.alloc(0);
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      if (head.length < 256) head = Buffer.concat([head, chunk]).subarray(0, 256);
      hash.update(chunk);
      clam?.write(chunk);
    }
    const sniffed = sniffMime(head);
    if (sniffed !== declaredMime) return { clean: false, detail: `Signature mismatch: declared ${declaredMime}, found ${sniffed ?? 'unknown'}` };
    if (hash.digest('hex') !== expectedSha) return { clean: false, detail: 'Checksum mismatch' };
    if (!clam) return { clean: true, detail: 'scan disabled (non-production)' };
    return clam.finish();
  }

  private async quarantine(id: string, key: string, detail: string) {
    await this.storage.delete(key).catch((err) => this.logger.error(`Failed to delete quarantined ${key}`, err));
    await this.prisma.medicalFile.update({ where: { id }, data: { scanStatus: 'INFECTED', scanDetail: detail, scannedAt: new Date(), deletedAt: new Date() } });
    await this.audit.record({ action: 'file.quarantined', entityType: 'MedicalFile', entityId: id, metadata: { detail } });
    await this.notifications.publishAdminEvent({ type: 'security.file_quarantined', title: 'Upload blocked by malware scan', body: detail });
  }

  /** Webhook target for GuardDuty Malware Protection (EventBridge → Lambda → here, HMAC-signed). */
  async applyExternalScan(key: string, clean: boolean, detail: string) {
    const file = await this.prisma.medicalFile.findUnique({ where: { s3Key: key } });
    if (!file || file.scanStatus !== 'PENDING') return { ok: true };
    if (!clean) await this.quarantine(file.id, key, detail);
    else await this.prisma.medicalFile.update({ where: { id: file.id }, data: { scanStatus: 'CLEAN', scannedAt: new Date(), scanDetail: detail } });
    return { ok: true };
  }

  async downloadUrl(fileId: string, actor: AuthUser) {
    const file = await this.prisma.medicalFile.findFirst({ where: { id: fileId, deletedAt: null } });
    if (!file) throw new NotFoundException();
    assertPatientAccess(actor, file.patientId);
    if (actor.role === 'PATIENT' && !file.visibleToPatient) throw new ForbiddenException();
    if (file.scanStatus !== 'CLEAN') throw new ConflictException('This file is still being checked. Try again in a moment.');
    return { url: await this.storage.presignDownload(file.s3Key, file.fileName), expiresInSeconds: 300, patientId: file.patientId };
  }

  list(patientId: string, actor: AuthUser, kind?: FileKind) {
    assertPatientAccess(actor, patientId);
    return this.prisma.medicalFile.findMany({
      where: { patientId, kind, deletedAt: null, ...(actor.role === 'PATIENT' ? { visibleToPatient: true, scanStatus: 'CLEAN' } : {}) },
      orderBy: { createdAt: 'desc' },
      select: { id: true, kind: true, fileName: true, mimeType: true, sizeBytes: true, scanStatus: true, description: true, teeth: true, createdAt: true, takenAt: true },
    });
  }

  async softDelete(fileId: string) {
    await this.prisma.medicalFile.update({ where: { id: fileId }, data: { deletedAt: new Date() } });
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
      },
    });
  }
}
