import { RoomStatus } from './room-status';
import { RoomPlayer } from './room-player';

export interface Room {
  id: string;
  code: string;
  status: RoomStatus;
  players: RoomPlayer[];
  createdAt: number;
  lastActivityAt: number;
}
