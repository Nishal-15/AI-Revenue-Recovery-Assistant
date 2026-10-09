import { Body, Controller, Get, Module, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { marketingGenerateSchema, receptionistMessageSchema } from '@aesthetiq/shared';
import { z } from 'zod';
import type { AuthUser, RequestMeta } from '../../common/auth-user';
import { Audit, CurrentUser, Public, ReqMeta, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { AppointmentsModule } from '../appointments/appointments.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { ClaudeClient } from './claude.client';
import { MarketingService } from './marketing.service';
import { ReceptionistService } from './receptionist.service';

@ApiTags('ai')
@Controller('ai')
export class AiController {
  constructor(
    private readonly receptionist: ReceptionistService,
    private readonly marketing: MarketingService,
  ) {}

  /** Website concierge chat — public, tightly rate limited. */
  @Post('receptionist')
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  chat(@Body(new ZodPipe(receptionistMessageSchema)) body: z.infer<typeof receptionistMessageSchema>, @ReqMeta() meta: RequestMeta) {
    return this.receptionist.chat(body, meta);
  }

  @Get('conversations/escalated')
  @ApiBearerAuth()
  @RequirePermissions('appointment:read')
  escalations() {
    return this.receptionist.recentEscalations();
  }

  @Get('conversations/:id')
  @ApiBearerAuth()
  @RequirePermissions('appointment:read')
  @Audit({ action: 'ai.conversation.read', entityType: 'AiConversation', idParam: 'id' })
  transcript(@Param('id') id: string) {
    return this.receptionist.transcript(id);
  }

  @Post('marketing/generate')
  @ApiBearerAuth()
  @RequirePermissions('marketing:ai')
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Audit({ action: 'ai.marketing.generate', entityType: 'MarketingDraft' })
  generate(@Body(new ZodPipe(marketingGenerateSchema)) body: z.infer<typeof marketingGenerateSchema>, @CurrentUser() user: AuthUser) {
    return this.marketing.generate(body, user);
  }

  @Get('marketing/drafts')
  @ApiBearerAuth()
  @RequirePermissions('marketing:ai')
  drafts() {
    return this.marketing.list();
  }

  @Patch('marketing/drafts/:id')
  @ApiBearerAuth()
  @RequirePermissions('marketing:ai')
  @Audit({ action: 'ai.marketing.review', entityType: 'MarketingDraft', idParam: 'id' })
  review(
    @Param('id') id: string,
    @Body(new ZodPipe(z.object({ status: z.enum(['PUBLISHED', 'ARCHIVED', 'IN_REVIEW']) }))) body: { status: 'PUBLISHED' | 'ARCHIVED' | 'IN_REVIEW' },
    @CurrentUser() user: AuthUser,
  ) {
    return this.marketing.review(id, body.status, user);
  }
}

@Module({
  imports: [SchedulingModule, AppointmentsModule],
  controllers: [AiController],
  providers: [ClaudeClient, ReceptionistService, MarketingService],
})
export class AiModule {}
