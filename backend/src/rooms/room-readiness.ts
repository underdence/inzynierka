import { MAX_ROOM_PLAYERS } from './room.constants';
import { Room } from './room';

export function isRoomReady(room: Room): boolean {
  return (
    room.players.length === MAX_ROOM_PLAYERS &&
    new Set(room.players.map((player) => player.id)).size ===
      MAX_ROOM_PLAYERS &&
    room.players.every((player) => player.isReady && player.isConnected)
  );
}
