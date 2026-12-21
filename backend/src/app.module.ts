import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module.js';
import { APP_FILTER } from '@nestjs/core';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { AuthModule } from './auth/auth.module';
import { RealtimeModule } from './realtime/realtime.module';
import { TrainingModule } from './training/training.module';
import { RoomsModule } from './rooms/rooms.module';
import { MatchHistoryController } from './games/match-history.controller';
import { MatchHistoryService } from './games/match-history.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    PrismaModule,
    AuthModule,
    RealtimeModule,
    TrainingModule,
    RoomsModule,
  ],
  controllers: [AppController, MatchHistoryController],
  providers: [
    AppService,
    MatchHistoryService,
    {
      provide: APP_FILTER,
      useClass: HttpExceptionFilter,
    },
  ],
})
export class AppModule {}
