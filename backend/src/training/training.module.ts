import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TrainingController } from './training.controller';
import { TrainingService } from './training.service';
import { TrainingSessionStore } from './training-session.store';
import { PrismaModule } from '../prisma/prisma.module.js';
import { TrainingHistoryService } from './training-history.service';
import { TrainingMaintenanceService } from './training-maintenance.service';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [TrainingController],
  providers: [
    TrainingService,
    TrainingSessionStore,
    TrainingHistoryService,
    TrainingMaintenanceService,
  ],
})
export class TrainingModule {}
