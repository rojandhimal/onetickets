import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { TicketingModule } from '../ticketing/index.js';
import { CheckInsController } from './check-ins.controller.js';
import { CheckInsRepository } from './check-ins.repository.js';
import { CheckInsService } from './check-ins.service.js';
import { DoorEventsController } from './door-events.controller.js';

@Module({
  imports: [DatabaseModule, TicketingModule],
  controllers: [CheckInsController, DoorEventsController],
  providers: [CheckInsRepository, CheckInsService],
  exports: [CheckInsService],
})
export class CheckInModule {}
