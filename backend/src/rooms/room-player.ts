import { RoomRole } from './room-role';

export interface RoomPlayer {
  id: string;
  nickname: string;
  role: RoomRole;
  isReady: boolean;
  isConnected: boolean;
}
