import {
  DIFFICULTIES,
  DURATIONS_SECONDS,
  type GameSettings,
} from '../games/game-rules';

export type RoomSettings = GameSettings;

export function isRoomSettings(value: unknown): value is RoomSettings {
  return (
    typeof value === 'object' &&
    value !== null &&
    'difficulty' in value &&
    'durationSeconds' in value &&
    DIFFICULTIES.some((level) => level === value.difficulty) &&
    DURATIONS_SECONDS.some((seconds) => seconds === value.durationSeconds)
  );
}
