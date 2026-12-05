import { BadRequestException, Body, Controller, Get, Module, Param, Patch, Post, ServiceUnavailableException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { marketingGenerateSchema, receptionistMessageSchema } from '@aesthetiq/shared';
import { z } from 'zod';
import type { AuthUser, RequestMeta } from '../../common/auth-user';
import { Audit, CurrentUser, Public, ReqMeta, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { AppointmentsModule } from '../appointments/appointments.module';
import { PatientsModule } from '../patients/patients.module';
import { VisitRequestsModule } from '../visit-requests/visit-requests.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { ConfirmationGate } from './confirmation-gate';
import { GeminiClient } from './gemini.client';
import { MarketingService } from './marketing.service';
import { PortalAssistantService } from './portal-assistant.service';
import { ReceptionistService } from './receptionist.service';
import { VoiceAgentGateway } from './voice-agent.gateway';
import { VOICE_CHANNEL, VoiceAgentService } from './voice-agent.service';
import { PrismaService } from '../../prisma/prisma.service';

const voiceTicketSchema = z.object({ callerPhone: z.string().trim().regex(/^\+?[0-9 ()-]{8,20}$/, 'Enter a mobile number') });

@ApiTags('ai')
@Controller('ai')
export class AiController {
  constructor(
    private readonly receptionist: ReceptionistService,
    private readonly marketing: MarketingService,
    private readonly portalAssistant: PortalAssistantService,
    private readonly voice: VoiceAgentService,
    private readonly prisma: PrismaService,
  ) {}

  /** Whether the voice booking agent is switched on (staff test page). */
  @Get('voice/status')
  @ApiBearerAuth()
  @RequirePermissions('appointment:create')
  voiceStatus() {
    return { enabled: this.voice.enabled, activeCalls: this.voice.activeCalls };
  }

  /** One-time, 60-second ticket to open a test call over the voice socket. */
  @Post('voice/ticket')
  @ApiBearerAuth()
  @RequirePermissions('appointment:create')
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Audit({ action: 'ai.voice.test_call', entityType: 'AiConversation' })
  async voiceTicket(@Body(new ZodPipe(voiceTicketSchema)) body: z.infer<typeof voiceTicketSchema>, @CurrentUser() user: AuthUser) {
    if (!this.voice.enabled) throw new ServiceUnavailableException({ code: 'AI_DISABLED', message: 'The voice agent is switched off (AI_VOICE_AGENT_ENABLED).' });
    try {
      return await this.voice.issueTicket(user, body.callerPhone);
    } catch {
      throw new BadRequestException('Enter a valid mobile number');
    }
  }

  /** Recent voice calls (newest first) for the staff page; open one with conversations/:id. */
  @Get('voice/calls')
  @ApiBearerAuth()
  @RequirePermissions('appointment:read')
  voiceCalls() {
    return this.prisma.aiConversation.findMany({
      where: { channel: VOICE_CHANNEL },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, createdAt: true, updatedAt: true, turnCount: true, escalated: true, patientId: true },
    });
  }

  /** Whether the patient portal shows the booking assistant. */
  @Get('portal-assistant/status')
  @ApiBearerAuth()
  @RequirePermissions('self:book')
  portalAssistantStatus() {
    return { enabled: this.portalAssistant.enabled };
  }

  /** Booking assistant in the patient portal — acts only as the signed-in patient. */
  @Post('portal-assistant')
  @ApiBearerAuth()
  @RequirePermissions('self:book')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Audit({ action: 'ai.portal_assistant', entityType: 'AiConversation' })
  portalChat(@Body(new ZodPipe(receptionistMessageSchema)) body: z.infer<typeof receptionistMessageSchema>, @CurrentUser() user: AuthUser) {
    return this.portalAssistant.chat(user, body);
  }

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
  imports: [SchedulingModule, AppointmentsModule, VisitRequestsModule, PatientsModule],
  controllers: [AiController],
  providers: [GeminiClient, ConfirmationGate, ReceptionistService, MarketingService, PortalAssistantService, VoiceAgentService, VoiceAgentGateway],
})
export class AiModule {}
