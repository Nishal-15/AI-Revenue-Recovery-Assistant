import { Body, Controller, ForbiddenException, Get, Global, Module, Param, Post, Query, Req, Delete } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { can, FILE_KINDS, uploadRequestSchema } from '@aesthetiq/shared';
import type { Request } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, Public, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { env } from '../../config/env';
import { FilesService } from './files.service';
import { StorageService } from './storage.service';

/** Clinical staff need file:read; patients pass here and are limited to their own files in the service. */
function assertCanReadFiles(user: AuthUser) {
  if (user.role !== 'PATIENT' && !can(user.role, 'file:read')) throw new ForbiddenException();
}

const listQuery = z.object({ patientId: z.string(), kind: z.enum(FILE_KINDS).optional() });
const scanResultSchema = z.object({ key: z.string(), clean: z.boolean(), detail: z.string().max(500) });

@ApiTags('files')
@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post('uploads')
  @ApiBearerAuth()
  @RequirePermissions('file:upload')
  @Audit({ action: 'file.upload.request', entityType: 'MedicalFile' })
  requestUpload(@Body(new ZodPipe(uploadRequestSchema)) body: z.infer<typeof uploadRequestSchema>, @CurrentUser() user: AuthUser) {
    return this.files.requestUpload(body, user);
  }

  @Post(':id/confirm')
  @ApiBearerAuth()
  @RequirePermissions('file:upload')
  @Audit({ action: 'file.upload.confirm', entityType: 'MedicalFile', idParam: 'id' })
  confirm(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.files.confirmUpload(id, user);
  }

  /** Staff need file:read; patients may list their own (ownership enforced in the service). */
  @Get()
  @ApiBearerAuth()
  @Audit({ action: 'file.list', entityType: 'MedicalFile' })
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>, @CurrentUser() user: AuthUser) {
    assertCanReadFiles(user);
    return this.files.list(q.patientId, user, q.kind);
  }

  @Get(':id/download')
  @ApiBearerAuth()
  @Audit({ action: 'file.download', entityType: 'MedicalFile', idParam: 'id' })
  download(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    assertCanReadFiles(user);
    return this.files.downloadUrl(id, user);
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
