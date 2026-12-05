import { Body, Controller, Delete, Get, Global, Module, Param, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { FILE_KINDS, MAX_UPLOAD_BYTES, UPLOADABLE_FILE_KINDS } from '@aesthetiq/shared';
import type { Response } from 'express';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { AuditService } from '../audit/audit.service';
import { FilesService } from './files.service';
import { StorageService } from './storage.service';

const uploadFields = z.object({
  patientId: z.string().min(1).max(40),
  kind: z.enum(UPLOADABLE_FILE_KINDS),
  description: z.string().trim().max(500).optional(),
  appointmentId: z.string().max(40).optional(),
  /** client-generated idempotency key (UUID) — a repeated submission returns the original receipt */
  uploadKey: z.string().uuid().optional(),
});
const contentQuery = z.object({ download: z.enum(['1', 'true']).optional() });
const staffListQuery = z.object({ patientId: z.string(), kind: z.enum(FILE_KINDS).optional(), includeArchived: z.enum(['true', 'false']).optional() });
const archiveBody = z.object({ reason: z.string().trim().min(3).max(300) });
const mineQuery = z.object({ patientId: z.string().min(1).max(40) });

/** Stream a decrypted document with headers that stop caching, sniffing and script execution. */
function sendDocument(res: Response, file: { fileName: string; mimeType: string }, body: Buffer, download: boolean) {
  const name = file.fileName.replace(/[^\w.\- ]/g, '_');
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Length', String(body.length));
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${name}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
  res.end(body);
}

@ApiTags('files')
@Controller('files')
export class FilesController {
  constructor(
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Upload an X-ray, lab report, patient record or clinical photo (multipart field "file").
   * Super Admin, Doctor and Nurse. The response is a receipt only.
   */
  @Post()
  @ApiBearerAuth()
  @RequirePermissions('file:upload')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  @Audit({ action: 'file.upload', entityType: 'MedicalFile' })
  upload(
    @UploadedFile() file: { buffer: Buffer; originalname: string; size: number } | undefined,
    @Body(new ZodPipe(uploadFields)) body: z.infer<typeof uploadFields>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.files.uploadDirect(file, body, user);
  }

  /** Upload receipts for the current user (nurse verification) — metadata only, never contents. */
  @Get('uploads/mine')
  @ApiBearerAuth()
  @RequirePermissions('file:upload')
  myUploads(@Query(new ZodPipe(mineQuery)) q: z.infer<typeof mineQuery>, @CurrentUser() user: AuthUser) {
    return this.files.myUploads(q.patientId, user);
  }

  /** List a patient's documents — Super Admin and Doctor only. */
  @Get()
  @ApiBearerAuth()
  @RequirePermissions('file:read')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Audit({ action: 'file.list', entityType: 'MedicalFile' })
  list(@Query(new ZodPipe(staffListQuery)) q: z.infer<typeof staffListQuery>, @CurrentUser() user: AuthUser) {
    return this.files.list(q.patientId, user, q.kind, q.includeArchived === 'true');
  }

  /** View (inline) or download a document — Super Admin and Doctor only. Every access is audited. */
  @Get(':id/content')
  @ApiBearerAuth()
  @RequirePermissions('file:read')
  // Opening/downloading: generous for a doctor reviewing a case, too slow for bulk scraping.
  @Throttle({ default: { limit: 40, ttl: 60_000 }, burst: { limit: 300, ttl: 3_600_000 } })
  async content(@Param('id') id: string, @Query(new ZodPipe(contentQuery)) q: z.infer<typeof contentQuery>, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const { file, body } = await this.files.content(id, user);
    await this.audit.record({ actorId: user.id, actorRole: user.role, action: q.download ? 'file.download' : 'file.view', entityType: 'MedicalFile', entityId: file.id, patientId: file.patientId });
    sendDocument(res, file, body, !!q.download);
  }

  /** The uploader removes their own upload within the delete window (wrong file / wrong patient). */
  @Delete(':id')
  @ApiBearerAuth()
  @RequirePermissions('file:upload')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Audit({ action: 'file.delete', entityType: 'MedicalFile', idParam: 'id' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.files.deleteUpload(id, user);
  }

  /** Clinical records are archived (retention), never hard-deleted. */
  @Post(':id/archive')
  @ApiBearerAuth()
  @RequirePermissions('document:release')
  @Audit({ action: 'file.archive', entityType: 'MedicalFile', idParam: 'id' })
  archive(@Param('id') id: string, @Body(new ZodPipe(archiveBody)) body: z.infer<typeof archiveBody>, @CurrentUser() user: AuthUser) {
    return this.files.archive(id, body.reason, user);
  }
}

@Global()
@Module({
  controllers: [FilesController],
  providers: [FilesService, StorageService],
  exports: [FilesService, StorageService],
})
export class FilesModule {}
