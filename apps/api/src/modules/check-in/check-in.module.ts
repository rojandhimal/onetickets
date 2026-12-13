import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { CheckInsController } from './check-ins.controller.js';
import { CheckInsRepository } from './check-ins.repository.js';
import { CheckInsService } from './check-ins.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [CheckInsController],
  providers: [CheckInsRepository, CheckInsService],
  exports: [CheckInsService],
})
export class CheckInModule {}
