import { MAX_ROOM_PLAYERS } from './room.constants';
import { Room } from './room';
import { RoomStatus } from './room-status';

export function canRematch(room: Room): boolean {
  return (
    room.status === RoomStatus.FINISHED &&
    room.players.length === MAX_ROOM_PLAYERS &&
    room.players.every((player) => player.isConnected)
  );
}
