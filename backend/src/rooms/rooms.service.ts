import { Injectable } from '@nestjs/common';
import { RoomStoreService } from './room-store.service';
import { randomUUID } from 'node:crypto';
import { Room } from './room';
import { RoomStatus } from './room-status';
import { RoomRole } from './room-role';
import { RoomJoinError } from './room-join-error';
import { canJoinRoom } from './room-capacity';
import { RoomSnapshot } from './room-snapshot';
import {
  MAX_ROOM_PLAYERS,
  ROOM_CODE_LENGTH,
  ROOM_CODE_ALPHABET,
} from './room.constants';
import { error } from 'node:console';
import { connected } from 'node:process';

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

  joinRoom(code: string, player: { id: string; nickname: string }): Room {
    const normalizedCode = code.trim().toUpperCase();

    if (
      normalizedCode.length !== ROOM_CODE_LENGTH ||
      [...normalizedCode].some((char) => !ROOM_CODE_ALPHABET.includes(char))
    ) {
      throw new RoomJoinError('INVALID_ROOM_CODE');
    }

    const room = this.roomStore.get(normalizedCode);

    if (!room) {
      throw new RoomJoinError('ROOM_NOT_FOUND');
    }

    if (room.players.some((member) => member.id === player.id)) {
      throw new RoomJoinError('ALREADY_IN_ROOM');
    }

    if (room.players.length >= MAX_ROOM_PLAYERS) {
      throw new RoomJoinError('ROOM_FULL');
    }

    if (!canJoinRoom(room)) {
      throw new RoomJoinError('ROOM_NOT_JOINABLE');
    }

    room.players.push({
      id: player.id,
      nickname: player.nickname,
      role: RoomRole.GUEST,
      isReady: false,
      isConnected: true,
    });

    room.lastActivityAt = Date.now();

    return room;
  }

  rollbackJoin(code: string, playerId: string): void {
    const room = this.roomStore.get(code);

    if (!room) {
      return;
    }

    room.players = room.players.filter(
      (player) => !(player.id === playerId && player.role === RoomRole.GUEST),
    );
  }

  deleteRoom(code: string): boolean {
    return this.roomStore.delete(code);
  }

  getRoomSnapshot(room: Room): RoomSnapshot {
    const host = room.players.find((player) => player.role === RoomRole.HOST);

    if (!host) {
      throw new Error('Host was not found.');
    }

    return {
      id: room.id,
      code: room.code,
      status: room.status,
      players: room.players.map((player) => ({ ...player })),
      hostId: host.id,
      canStart: room.status === RoomStatus.READY,
    };
  }
}
