import { generateTask } from '../math/generate-task';
import { isRoomSettings } from '../rooms/room-settings';
import { QUESTION_RULES } from './game-rules';

describe('Duel rules', () => {
  it.each(
    ['easy', 'medium', 'hard'].flatMap((difficulty) =>
      [30, 60, 90].map((durationSeconds) => ({ difficulty, durationSeconds })),
    ),
  )('accepts $difficulty for $durationSeconds seconds', (settings) => {
    expect(isRoomSettings(settings)).toBe(true);
  });

  it.each([
    null,
    {},
    { difficulty: 'expert', durationSeconds: 30 },
    { difficulty: 'easy', durationSeconds: 120 },
    { difficulty: 'easy', durationSeconds: '60' },
    { difficulty: 'easy', durationSeconds: 0 },
  ])('rejects invalid duel settings %j', (settings) => {
    expect(isRoomSettings(settings)).toBe(false);
  });

  it('uses the single-task generator with the existing arithmetic ranges', () => {
    expect(QUESTION_RULES.generate).toBe(generateTask);
  });
});
