import { Controller, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Audit, RequirePermissions } from '../../common/decorators';
import { DoctorDigestService, ReminderService } from './reminders';

/** Super Admin: run due reminders / the daily summary now (normally every minute by the scheduler). Idempotent. */
@ApiTags('notifications')
@ApiBearerAuth()
@Controller('ops/notifications')
export class NotificationOpsController {
  constructor(
    private readonly reminders: ReminderService,
    private readonly digests: DoctorDigestService,
  ) {}

  @Post('run')
  @RequirePermissions('settings:manage')
  @Audit({ action: 'ops.notifications.run' })
  async run() {
    return { reminders: await this.reminders.processDue(), digests: await this.digests.run() };
  }
}
