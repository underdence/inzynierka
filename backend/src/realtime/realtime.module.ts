import { MatchResultsService } from '../games/match-results.service';
import { PrismaModule } from '../prisma/prisma.module.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RealtimeGateway } from './realtime.gateway';
import { RoomsModule } from '../rooms/rooms.module';

@Module({
  imports: [AuthModule, RoomsModule, PrismaModule],
  providers: [RealtimeGateway, MatchResultsService],
})
export class RealtimeModule {}
