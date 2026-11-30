import { Injectable, Logger } from '@nestjs/common';
import { TrainingSessionStore } from './training-session.store';
import { TrainingHistoryService } from './training-history.service';
import type { OnModuleInit, OnModuleDestroy } from '@nestjs/common';

@Injectable()
export class TrainingMaintenanceService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(TrainingMaintenanceService.name);
  private cleanupTimer: ReturnType<typeof setInterval> | undefined;
  private currentRun: Promise<void> | undefined;

  constructor(
    private readonly store: TrainingSessionStore,
    private readonly history: TrainingHistoryService,
  ) {}

  async processFinishedSessions(): Promise<void> {
    const retentionMs = 10 * 60 * 1000;

    const endedSessions = this.store.findFinished();

    for (const session of endedSessions) {
      try {
        await this.history.saveFinishedSession(session);

        if (Date.now() >= session.endsAt + retentionMs) {
          this.store.remove(session.id);
        }
      } catch (error: unknown) {
        this.logger.error(
          `Nie udało się przetworzyć treningu ${session.id}.`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }
  }

  onModuleInit(): void {
    this.cleanupTimer = setInterval(() => {
      if (this.currentRun !== undefined) {
        return;
      }

      this.currentRun = this.processFinishedSessions()
        .catch((error: unknown) => {
          this.logger.error(
            'Błąd cyklicznego przetwarzania treningów.',
            error instanceof Error ? error.stack : undefined,
          );
        })
        .finally(() => {
          this.currentRun = undefined;
        });
    }, 60_000);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.cleanupTimer !== undefined) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = undefined;
    }

    if (this.currentRun !== undefined) {
      await this.currentRun;
    }
  }
}
