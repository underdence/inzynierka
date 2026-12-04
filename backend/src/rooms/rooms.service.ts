import { Injectable } from '@nestjs/common';
import { RoomStoreService } from './room-store.service';
import { randomUUID } from 'node:crypto';
import { Room } from './room';
import { RoomStatus } from './room-status';
import { RoomRole } from './room-role';

@Injectable()
export class RoomsService {
  constructor(private readonly roomStore: RoomStoreService) {}

  createRoom(player: { id: string; nickname: string }): Room {
    const now = Date.now();
    const room: Room = {
      id: randomUUID(),
      code: this.roomStore.generateCode(),
      status: RoomStatus.WAITING,
      players: [
        {
          id: player.id,
          nickname: player.nickname,
          role: RoomRole.HOST,
          isReady: false,
          isConnected: true,
        },
      ],
      createdAt: now,
      lastActivityAt: now,
    };

    this.roomStore.add(room);

    return room;
  }

  deleteRoom(code: string): boolean {
    return this.roomStore.delete(code);
  }
}
