import { Body, Controller, ForbiddenException, Get, Global, Module, Param, Post, Query, Req, Res, Delete, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { FILE_KINDS, MAX_UPLOAD_BYTES, UPLOADABLE_FILE_KINDS } from '@aesthetiq/shared';
import type { Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, Public, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { env } from '../../config/env';
import { FilesService } from './files.service';
import { StorageService } from './storage.service';

const listQuery = z.object({ patientId: z.string(), kind: z.enum(FILE_KINDS).optional() });
const uploadFields = z.object({
  patientId: z.string().min(1).max(40),
  kind: z.enum(UPLOADABLE_FILE_KINDS),
  description: z.string().trim().max(500).optional(),
  appointmentId: z.string().max(40).optional(),
});
const contentQuery = z.object({ download: z.enum(['1', 'true']).optional() });
const scanResultSchema = z.object({ key: z.string(), clean: z.boolean(), detail: z.string().max(500) });

@ApiTags('files')
@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  /**
   * Upload an X-ray, lab report, patient record or clinical photo (multipart field "file").
   * Super Admin, Doctor and Nurse. The response is a receipt only.
   */
  @Post()
  @ApiBearerAuth()
  @RequirePermissions('file:upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  @Audit({ action: 'file.upload', entityType: 'MedicalFile' })
  upload(
    @UploadedFile() file: { buffer: Buffer; originalname: string; size: number } | undefined,
    @Body(new ZodPipe(uploadFields)) body: z.infer<typeof uploadFields>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.files.uploadDirect(file, body, user);
  }

  /** List a patient's files — Super Admin and Doctor only. */
  @Get()
  @ApiBearerAuth()
  @RequirePermissions('file:read')
  @Audit({ action: 'file.list', entityType: 'MedicalFile' })
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>, @CurrentUser() user: AuthUser) {
    return this.files.list(q.patientId, user, q.kind);
  }

  /** View (inline) or download a file — Super Admin and Doctor only. Every access is audited. */
  @Get(':id/content')
  @ApiBearerAuth()
  @RequirePermissions('file:read')
  @Audit({ action: 'file.view', entityType: 'MedicalFile', idParam: 'id' })
  async content(@Param('id') id: string, @Query(new ZodPipe(contentQuery)) q: z.infer<typeof contentQuery>, @Res() res: Response) {
    const { file, body } = await this.files.content(id);
    const name = file.fileName.replace(/[^\w.\- ]/g, '_');
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(body.length));
    res.setHeader('Content-Disposition', `${q.download ? 'attachment' : 'inline'}; filename="${name}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    res.end(body);
  }

  @Delete(':id')
  @ApiBearerAuth()
  @RequirePermissions('record:write')
  @Audit({ action: 'file.delete', entityType: 'MedicalFile', idParam: 'id' })
  remove(@Param('id') id: string) {
    return this.files.softDelete(id);
  }

  /** GuardDuty Malware Protection result relay (HMAC-SHA256 of the raw body). */
  @Post('scan-result')
  @Public()
  scanResult(@Req() req: RawBodyRequest<Request>, @Body(new ZodPipe(scanResultSchema)) body: z.infer<typeof scanResultSchema>) {
    const secret = env().MALWARE_WEBHOOK_SECRET;
    const sig = req.get('x-signature') ?? '';
    if (!secret || !req.rawBody) throw new ForbiddenException();
    const expected = createHmac('sha256', secret).update(req.rawBody).digest('hex');
    if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw new ForbiddenException();
    return this.files.applyExternalScan(body.key, body.clean, body.detail);
  }
}

@Global()
@Module({
  controllers: [FilesController],
  providers: [FilesService, StorageService],
  exports: [FilesService, StorageService],
})
export class FilesModule {}
