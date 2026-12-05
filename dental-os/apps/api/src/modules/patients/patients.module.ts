import { Module } from '@nestjs/common';
import { PatientCodeService } from './patient-code.service';
import { PatientsController, SearchController } from './patients.controller';
import { PatientsService } from './patients.service';
import { RecordsService } from './records.service';

@Module({
  controllers: [PatientsController, SearchController],
  providers: [PatientsService, RecordsService, PatientCodeService],
  exports: [PatientsService, RecordsService, PatientCodeService],
})
export class PatientsModule {}
