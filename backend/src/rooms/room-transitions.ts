import { RoomStatus } from './room-status';

export const ROOM_TRANSITIONS: Record<RoomStatus, RoomStatus[]> = {
  [RoomStatus.WAITING]: [RoomStatus.READY, RoomStatus.CLOSED],
  [RoomStatus.READY]: [
    RoomStatus.PLAYING,
    RoomStatus.CLOSED,
    RoomStatus.WAITING,
  ],
  [RoomStatus.PLAYING]: [RoomStatus.FINISHED],
  [RoomStatus.FINISHED]: [RoomStatus.WAITING, RoomStatus.CLOSED],
  [RoomStatus.CLOSED]: [],
};

export function canTransition(from: RoomStatus, to: RoomStatus): boolean {
  return ROOM_TRANSITIONS[from].includes(to);
}
