import { Room } from './room';
import { Injectable } from '@nestjs/common';
import { generateUniqueRoomCode } from './room-code';
import { isRoomExpired } from './room-expiration';
import { RoomStatus } from './room-status';

@Injectable()
export class RoomStoreService {
  private readonly rooms = new Map<string, Room>();
  private readonly expiredRooms: Room[] = [];

  hasCode(code: string): boolean {
    return this.get(code) !== undefined;
  }

  add(room: Room): void {
    if (this.hasCode(room.code)) {
      throw new Error('Room code already exists');
    }
    this.rooms.set(room.code, room);
  }

  get(code: string): Room | undefined {
    const room = this.rooms.get(code);

    if (!room) {
      return undefined;
    }
    if (isRoomExpired(room, Date.now())) {
      room.status = RoomStatus.CLOSED;
      this.expiredRooms.push(room);
      this.delete(code);
      return undefined;
    }

    return room;
  }

  delete(code: string): boolean {
    return this.rooms.delete(code);
  }

  getOccupiedCodes(): ReadonlySet<string> {
    this.removeExpiredRooms();

    return new Set(this.rooms.keys());
  }

  generateCode(): string {
    return generateUniqueRoomCode(this.getOccupiedCodes());
  }

  removeExpiredRooms(now: number = Date.now()): void {
    for (const [code, room] of this.rooms) {
      if (isRoomExpired(room, now)) {
        room.status = RoomStatus.CLOSED;
        this.expiredRooms.push(room);
        this.delete(code);
      }
    }
  }

  drainExpiredRooms(): Room[] {
    return this.expiredRooms.splice(0);
  }
}
