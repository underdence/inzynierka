import { RoomStatus } from './room-status';
import { RoomPlayer } from './room-player';

export interface RoomSnapshot {
  id: string;
  code: string;
  status: RoomStatus;
  players: RoomPlayer[];
  hostId: string;
  canStart: boolean;
}
