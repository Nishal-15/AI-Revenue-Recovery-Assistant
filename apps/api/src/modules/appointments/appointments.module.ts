import { Module } from '@nestjs/common';
import { PatientsModule } from '../patients/patients.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { AppointmentsController, WaitingRoomController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';
import { WaitingRoomService } from './waiting-room.service';

@Module({
  imports: [SchedulingModule, PatientsModule],
  controllers: [AppointmentsController, WaitingRoomController],
  providers: [AppointmentsService, WaitingRoomService],
  exports: [AppointmentsService],
})
export class AppointmentsModule {}
