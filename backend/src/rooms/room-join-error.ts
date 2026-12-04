export type RoomJoinErrorCode =
  | 'INVALID_ROOM_CODE'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_NOT_JOINABLE'
  | 'ALREADY_IN_ROOM';

export class RoomJoinError extends Error {
  constructor(public readonly code: RoomJoinErrorCode) {
    super(code);
    this.name = 'RoomJoinError';
  }
}
