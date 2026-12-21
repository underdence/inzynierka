import type { Difficulty } from '../math/math.types';

export interface RoomSettings {
  difficulty: Difficulty;
  durationSeconds: 30 | 60 | 90;
}

export function isRoomSettings(value: unknown): value is RoomSettings {
  return (
    typeof value === 'object' &&
    value !== null &&
    'difficulty' in value &&
    'durationSeconds' in value &&
    (value.difficulty === 'easy' ||
      value.difficulty === 'medium' ||
      value.difficulty === 'hard') &&
    (value.durationSeconds === 30 ||
      value.durationSeconds === 60 ||
      value.durationSeconds === 90)
  );
}
