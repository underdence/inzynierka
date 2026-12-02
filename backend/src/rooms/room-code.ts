import { randomInt } from 'node:crypto';
import {
  ROOM_CODE_LENGTH,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_MAX_ATTEMPTS,
} from './room.constants.js';

export function generateRoomCode(): string {
  let code = '';

  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    const index = randomInt(0, ROOM_CODE_ALPHABET.length);
    code += ROOM_CODE_ALPHABET[index];
  }

  return code;
}

export function generateUniqueRoomCode(
  existingCodes: ReadonlySet<string>,
  generateCode: () => string = generateRoomCode,
): string {
  for (let i = 0; i < ROOM_CODE_MAX_ATTEMPTS; i++) {
    const code = generateCode();
    if (!existingCodes.has(code)) {
      return code;
    }
  }
  throw new Error('Unable to generate a unique room code');
}
