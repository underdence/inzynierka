import { ROOM_IDLE_TTL_MS } from './room.constants';
import { Room } from './room';
import { RoomStatus } from './room-status';

export function isRoomExpired(room: Room, now: number): boolean {
  if (room.status === RoomStatus.PLAYING) {
    return false;
  } else if (room.status === RoomStatus.CLOSED) {
    return true;
  }

  return now - room.lastActivityAt >= ROOM_IDLE_TTL_MS;
}
