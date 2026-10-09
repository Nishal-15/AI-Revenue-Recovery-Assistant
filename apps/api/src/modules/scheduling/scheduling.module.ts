import { Module } from '@nestjs/common';
import { AvailabilityService } from './availability.service';
import { CalendarService } from './calendar.service';
import { NoShowService } from './no-show.service';
import { SchedulingController } from './scheduling.controller';

@Module({
  controllers: [SchedulingController],
  providers: [AvailabilityService, CalendarService, NoShowService],
  exports: [AvailabilityService, CalendarService, NoShowService],
})
export class SchedulingModule {}
