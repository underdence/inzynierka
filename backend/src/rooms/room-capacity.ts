import { Room } from './room';
import { MAX_ROOM_PLAYERS } from './room.constants';
import { RoomStatus } from './room-status';

export function canJoinRoom(room: Room): boolean {
  return (
    room.status === RoomStatus.WAITING && room.players.length < MAX_ROOM_PLAYERS
  );
}
