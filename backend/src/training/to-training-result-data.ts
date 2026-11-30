import type { TrainingResult } from '../generated/prisma/client.js';
import type { TrainingSession } from './training.types';

export function toTrainingResultData(session: TrainingSession): TrainingResult {
  return {
    id: session.id,
    userId: session.playerId,
    difficulty: session.settings.difficulty,
    operations: [...session.settings.operations],
    durationSeconds: session.settings.durationSeconds,
    score: session.score,
    attempts: session.attempts,
    startedAt: new Date(session.startedAt),
    finishedAt: new Date(session.endsAt),
  };
}
