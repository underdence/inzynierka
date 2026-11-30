import { Injectable } from '@nestjs/common';
import type { TrainingSession } from './training.types';

@Injectable()
export class TrainingSessionStore {
  private readonly sessions = new Map<string, TrainingSession>();

  save(session: TrainingSession): void {
    this.sessions.set(session.id, session);
  }

  findById(sessionId: string): TrainingSession | undefined {
    return this.sessions.get(sessionId);
  }

  findFinished(): TrainingSession[] {
    const now = Date.now();
    const finishedSessions: TrainingSession[] = [];

    for (const session of this.sessions.values()) {
      if (now >= session.endsAt) {
        finishedSessions.push(session);
      }
    }

    return finishedSessions;
  }

  remove(sessionId: string): void {
    this.sessions.delete(sessionId);
  }
}
