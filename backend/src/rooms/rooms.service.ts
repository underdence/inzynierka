import { DEFAULT_SETTINGS } from '../games/game-rules';
import { GameClock } from '../games/game-clock';
import { GameLifecycle } from '../games/game-lifecycle';
import { isRoomReady } from './room-readiness';
import { isRoomSettings } from './room-settings';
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

type LobbyResult =
  | { ok: true; room: Room; changed: boolean }
  | { ok: false; error: { code: string; message: string } };

@Injectable()
export class RoomsService {
  readonly games = new GameLifecycle();
  readonly clock = new GameClock(this.games);

  constructor(private readonly roomStore: RoomStoreService) {}

  createRoom(player: { id: string; nickname: string }): Room {
    const now = Date.now();
    const room: Room = {
      id: randomUUID(),
      code: this.roomStore.generateCode(),
      status: RoomStatus.WAITING,
      settings: { ...DEFAULT_SETTINGS },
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
      normalizedCode
        .split('')
        .some((char) => !ROOM_CODE_ALPHABET.includes(char))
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

  connectedRoom(connection: {
    roomCode: string;
    roomId: string;
    playerId: string;
  }) {
    const room = this.roomStore.get(connection.roomCode);
    if (
      room?.id === connection.roomId &&
      room.players.some((p) => p.id === connection.playerId && p.isConnected)
    )
      return room;
  }

  updateLobby(
    connection: { roomCode: string; roomId: string; playerId: string },
    action: 'ready' | 'settings',
    payload: unknown,
  ): LobbyResult {
    const room = this.connectedRoom(connection);
    const player = room?.players.find((p) => p.id === connection.playerId);
    if (!room || !player) {
      return {
        ok: false,
        error: {
          code: 'NOT_IN_ROOM',
          message: 'Brak aktywnego połączenia z pokojem.',
        },
      };
    }
    if (
      this.games.isCountingDown(room) &&
      action === 'ready' &&
      player.isReady &&
      typeof payload === 'object' &&
      payload !== null &&
      'isReady' in payload &&
      payload.isReady === true
    )
      return { ok: true, room, changed: false };
    if (
      this.games.isCountingDown(room) ||
      (room.status !== RoomStatus.WAITING && room.status !== RoomStatus.READY)
    ) {
      return {
        ok: false,
        error: {
          code: 'INVALID_STATE',
          message: 'Zmiany są dostępne tylko w lobby.',
        },
      };
    }

    if (action === 'ready') {
      if (
        typeof payload !== 'object' ||
        payload === null ||
        !('isReady' in payload) ||
        typeof payload.isReady !== 'boolean'
      ) {
        return {
          ok: false,
          error: {
            code: 'INVALID_PAYLOAD',
            message: 'Pole isReady musi mieć wartość true lub false.',
          },
        };
      }
      if (player.isReady === payload.isReady)
        return { ok: true, room, changed: false };
      player.isReady = payload.isReady;
    } else {
      if (player.role !== RoomRole.HOST) {
        return {
          ok: false,
          error: {
            code: 'NOT_HOST',
            message: 'Tylko gospodarz może zmienić ustawienia.',
          },
        };
      }
      if (!isRoomSettings(payload)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_PAYLOAD',
            message: 'Nieprawidłowy poziom trudności lub czas gry.',
          },
        };
      }
      const { difficulty, durationSeconds } = payload;
      if (
        room.settings.difficulty === difficulty &&
        room.settings.durationSeconds === durationSeconds
      ) {
        return { ok: true, room, changed: false };
      }
      room.settings = { difficulty, durationSeconds };
      for (const member of room.players) member.isReady = false;
    }

    room.status = isRoomReady(room) ? RoomStatus.READY : RoomStatus.WAITING;
    room.lastActivityAt = Date.now();
    return { ok: true, room, changed: true };
  }

  rollbackJoin(code: string, playerId: string, roomId?: string): void {
    const room = this.roomStore.get(code);

    if (!room || (roomId !== undefined && room.id !== roomId)) {
      return;
    }

    room.players = room.players.filter(
      (player) => !(player.id === playerId && player.role === RoomRole.GUEST),
    );
  }

  deleteRoom(code: string, roomId?: string): boolean {
    const room = this.roomStore.get(code);

    if (!room || (roomId !== undefined && room.id !== roomId)) {
      return false;
    }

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
      settings: { ...room.settings },
      players: room.players.map((player) => ({ ...player })),
      hostId: host.id,
      canStart: room.status === RoomStatus.READY && isRoomReady(room),
    };
  }

  leaveRoom(code: string, playerId: string, roomId?: string): Room | undefined {
    const room = this.roomStore.get(code);
    if (!room || (roomId !== undefined && room.id !== roomId)) {
      return undefined;
    }

    const player = room.players.find((player) => player.id === playerId);

    if (!player || room.status === RoomStatus.PLAYING) {
      return undefined;
    }

    if (player.role === RoomRole.HOST) {
      room.status = RoomStatus.CLOSED;
      this.games.reconcileCountdown(room);
      this.roomStore.delete(room.code);

      return room;
    }

    if (player.role === RoomRole.GUEST) {
      room.status = RoomStatus.WAITING;
      room.players = room.players.filter((player) => player.id !== playerId);
      const host = room.players.find((player) => player.role === RoomRole.HOST);
      if (host) {
        host.isReady = false;
      }
      this.games.reconcileCountdown(room);
      room.lastActivityAt = Date.now();

      return room;
    }

    return undefined;
  }

  disconnectPlayer(
    code: string,
    playerId: string,
    roomId?: string,
  ): Room | undefined {
    const room = this.roomStore.get(code);

    if (!room || (roomId !== undefined && room.id !== roomId)) {
      return undefined;
    }
    const player = room.players.find((player) => player.id === playerId);

    if (!player || !player.isConnected) {
      return undefined;
    }

    this.clock.beforeDisconnect(room);
    player.isConnected = false;
    this.clock.publishConnection(room);
    player.isReady = false;
    this.games.reconcileCountdown(room);

    if (room.status === RoomStatus.READY) {
      room.status = RoomStatus.WAITING;
    }

    room.lastActivityAt = Date.now();

    return room;
  }

  collectExpiredRooms(): Room[] {
    this.roomStore.removeExpiredRooms();

    const expired = this.roomStore.drainExpiredRooms();
    for (const room of expired) this.games.reconcileCountdown(room);
    return expired;
  }
}
