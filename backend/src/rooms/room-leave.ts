import { Room } from './room';
import { RoomStatus } from './room-status';

export function canLeaveRoom(room: Room, playerId: string): boolean {
  return (
    room.status !== RoomStatus.CLOSED &&
    room.players.some((player) => player.id === playerId)
  );
}
