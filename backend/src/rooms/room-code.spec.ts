import { generateRoomCode, generateUniqueRoomCode } from './room-code';
import {
  ROOM_CODE_LENGTH,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_MAX_ATTEMPTS,
} from './room.constants';

describe('generateRoomCode', () => {
  it('should generate a code with the correct length', () => {
    const code = generateRoomCode();

    expect(code.length).toBe(ROOM_CODE_LENGTH);
  });

  it('should contain only allowed characters', () => {
    const code = generateRoomCode();

    for (const character of code) {
      expect(ROOM_CODE_ALPHABET).toContain(character);
    }
  });

  it('should generate valid codes repeatedly', () => {
    for (let i = 0; i < 100; i++) {
      const code = generateRoomCode();

      expect(code.length).toBe(ROOM_CODE_LENGTH);

      for (const character of code) {
        expect(ROOM_CODE_ALPHABET).toContain(character);
      }
    }
  });
});

describe('generateUniqueRoomCode', () => {
  it('should generate a code when no codes are occupied', () => {
    const existingCodes = new Set<string>();

    const code = generateUniqueRoomCode(existingCodes);

    expect(code.length).toBe(ROOM_CODE_LENGTH);
  });

  it('should return an unoccupied code', () => {
    const existingCodes = new Set<string>(['ABC234', 'DEF567', 'XYZ789']);

    const code = generateUniqueRoomCode(existingCodes);

    expect(existingCodes.has(code)).toBe(false);
  });

  it('should not modify existing codes', () => {
    const existingCodes = new Set<string>(['ABC234']);

    generateUniqueRoomCode(existingCodes);

    expect(existingCodes.size).toBe(1);
    expect(existingCodes.has('ABC234')).toBe(true);
  });
});

describe('room code collisions', () => {
  it('should retry when a generated code is occupied', () => {
    const existingCodes = new Set(['ABC234']);

    const generateCode = jest
      .fn()
      .mockReturnValueOnce('ABC234')
      .mockReturnValueOnce('DEF567');

    const code = generateUniqueRoomCode(existingCodes, generateCode);

    expect(code).toBe('DEF567');
    expect(generateCode).toHaveBeenCalledTimes(2);
  });

  it('should throw an error after reaching the maximum attempts', () => {
    const existingCodes = new Set(['ABC234']);

    const generateCode = jest.fn().mockReturnValue('ABC234');

    expect(() => generateUniqueRoomCode(existingCodes, generateCode)).toThrow(
      'Unable to generate a unique room code',
    );

    expect(generateCode).toHaveBeenCalledTimes(ROOM_CODE_MAX_ATTEMPTS);
  });
});
