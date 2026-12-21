import { generateTask } from '../math/generate-task';
import type { Difficulty } from '../math/math.types';

export const DIFFICULTIES = [
  'easy',
  'medium',
  'hard',
] as const satisfies readonly Difficulty[];
export const DURATIONS_SECONDS = [30, 60, 90] as const;

export interface GameSettings {
  difficulty: (typeof DIFFICULTIES)[number];
  durationSeconds: (typeof DURATIONS_SECONDS)[number];
}

export const DEFAULT_SETTINGS = Object.freeze({
  difficulty: 'easy',
  durationSeconds: 30,
} satisfies GameSettings);

export const COUNTDOWN_SECONDS = 3;
export const OVERTIME_SECONDS = 5;
export const INACTIVITY_MS = 30_000;

// Generate one task per shared sequence index, without a finite training pool.
export const QUESTION_RULES = Object.freeze({
  generate: generateTask,
  firstIndex: 1,
  correct: Object.freeze({ points: 1, advance: 1 }),
  incorrect: Object.freeze({ points: 0, advance: 0 }),
});
