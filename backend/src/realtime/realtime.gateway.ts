import {
  Logger,
  UnauthorizedException,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  ConnectedSocket,
  SubscribeMessage,
  WebSocketGateway,
  MessageBody,
} from '@nestjs/websockets';
import type {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { ConfigService } from '@nestjs/config';
import { parse } from 'cookie';
import { PlayerIdentityService } from '../auth/player-identity.service';
import { RoomsService } from '../rooms/rooms.service';
import {
  RoomJoinError,
  type RoomJoinErrorCode,
} from '../rooms/room-join-error';
import { Room } from '../rooms/room';
import { RoomSnapshot } from '../rooms/room-snapshot';
import { RoomStatus } from '../rooms/room-status';

@WebSocketGateway({
  namespace: '/realtime',
})
export class RealtimeGateway
  implements
    OnGatewayInit,
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly diagnosticRoom = 'diagnostic:socket-spike';
  private readonly roomConnections = new Map<
    string,
    { playerId: string; roomCode: string; roomId: string }
  >();
  private readonly pendingRoomOperations = new Set<string>();
  private cleanupTimer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly config: ConfigService,
    private readonly playerIdentityService: PlayerIdentityService,
    private readonly roomsService: RoomsService,
  ) {}

  afterInit(namespace: Namespace): void {
    const allowedOrigin = this.config.getOrThrow<string>('FRONTEND_ORIGIN');

    namespace.use((socket, next) => {
      if (socket.handshake.headers.origin !== allowedOrigin) {
        next(new Error('Niedozwolone źródło połączenia.'));
        return;
      }

      const cookies = parse(socket.handshake.headers.cookie ?? '');

      void this.playerIdentityService
        .resolve(cookies.math_duel_session, cookies.math_duel_guest)
        .then(
          (player) => {
            this.logger.log(
              `Rozpoznano gracza: ${player.type}, id=${player.id}`,
            );

            next();
          },
          (error: unknown) => {
            if (error instanceof UnauthorizedException) {
              next(new Error('Brak ważnej sesji gracza.'));
              return;
            }

            this.logger.error(
              'Błąd sprawdzania sesji Socket.IO.',
              error instanceof Error ? error.stack : undefined,
            );

            next(new Error('Nie udało się sprawdzić sesji.'));
          },
        );
    });

    this.cleanupTimer = setInterval(() => {
      this.cleanupExpiredRooms(namespace);
    }, 60_000);
  }

  handleConnection(client: Socket): void {
    this.logger.log(`Połączono klienta: ${client.id}`);
  }

  handleDisconnect(client: Socket): void {
    this.logger.log(`Rozłączono klienta: ${client.id}`);

    const connection = this.roomConnections.get(client.id);

    if (!connection) {
      return;
    }

    this.roomConnections.delete(client.id);

    const room = this.roomsService.disconnectPlayer(
      connection.roomCode,
      connection.playerId,
      connection.roomId,
    );

    if (!room) {
      return;
    }

    this.broadcastRoomState(client, room);
  }

  @SubscribeMessage('connection:check')
  async handleConnectionCheck(@ConnectedSocket() client: Socket) {
    const cookies = parse(client.handshake.headers.cookie ?? '');

    try {
      const player = await this.playerIdentityService.resolve(
        cookies.math_duel_session,
        cookies.math_duel_guest,
      );

      this.logger.log(`Odebrano connection:check od ${client.id}`);

      return {
        ok: true,
        socketId: client.id,
        serverTime: new Date().toISOString(),
        player,
      };
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        return {
          ok: false,
          error: {
            code: 'UNAUTHORIZED',
            message: 'Sesja wygasła lub została unieważniona.',
          },
        };
      }

      this.logger.error(
        'Błąd obsługi connection:check.',
        error instanceof Error ? error.stack : undefined,
      );

      return {
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Nie udało się obsłużyć wiadomości.',
        },
      };
    }
  }

  @SubscribeMessage('diagnostic:join')
  async handleDiagnosticJoin(@ConnectedSocket() client: Socket) {
    const cookies = parse(client.handshake.headers.cookie ?? '');

    try {
      const player = await this.playerIdentityService.resolve(
        cookies.math_duel_session,
        cookies.math_duel_guest,
      );

      await client.join(this.diagnosticRoom);

      this.logger.log(
        `Gracz ${player.id}, połączenie ${client.id}, dołączył do ${this.diagnosticRoom}`,
      );

      return {
        ok: true,
        room: this.diagnosticRoom,
        player: {
          type: player.type,
          id: player.id,
          nickname: player.nickname,
        },
      };
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        return {
          ok: false,
          error: {
            code: 'UNAUTHORIZED',
            message: 'Sesja wygasła lub została unieważniona.',
          },
        };
      }

      this.logger.error(
        'Błąd obsługi diagnostic:join.',
        error instanceof Error ? error.stack : undefined,
      );

      return {
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Nie udało się dołączyć do pokoju diagnostycznego.',
        },
      };
    }
  }

  @SubscribeMessage('diagnostic:ping')
  async handleDiagnosticPing(@ConnectedSocket() client: Socket) {
    const cookies = parse(client.handshake.headers.cookie ?? '');

    try {
      const player = await this.playerIdentityService.resolve(
        cookies.math_duel_session,
        cookies.math_duel_guest,
      );

      if (!client.rooms.has(this.diagnosticRoom)) {
        return {
          ok: false,
          error: {
            code: 'NOT_IN_ROOM',
            message: 'Najpierw dołącz do pokoju diagnostycznego.',
          },
        };
      }

      const notification = {
        sender: {
          type: player.type,
          id: player.id,
          nickname: player.nickname,
        },
        message: 'Pozdrowienia z drugiej przeglądarki!',
        serverTime: new Date().toISOString(),
      };

      client.nsp
        .to(this.diagnosticRoom)
        .emit('diagnostic:message', notification);

      return {
        ok: true,
      };
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        return {
          ok: false,
          error: {
            code: 'UNAUTHORIZED',
            message: 'Sesja wygasła lub została unieważniona.',
          },
        };
      }

      this.logger.error(
        'Błąd obsługi diagnostic:ping.',
        error instanceof Error ? error.stack : undefined,
      );

      return {
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Nie udało się wysłać wiadomości.',
        },
      };
    }
  }

  @SubscribeMessage('room:create')
  async handleRoomCreate(@ConnectedSocket() client: Socket) {
    const cookies = parse(client.handshake.headers.cookie ?? '');

    if (this.pendingRoomOperations.has(client.id)) {
      return {
        ok: false,
        error: {
          code: 'ROOM_OPERATION_PENDING',
          message: 'Operacja na pokoju jest już wykonywana.',
        },
      };
    }

    this.pendingRoomOperations.add(client.id);

    try {
      const player = await this.playerIdentityService.resolve(
        cookies.math_duel_session,
        cookies.math_duel_guest,
      );

      if (!client.connected) {
        return {
          ok: false,
          error: {
            code: 'CLIENT_DISCONNECTED',
            message: 'Połączenie zostało przerwane.',
          },
        };
      }

      this.cleanupExpiredRooms(client.nsp);

      if (this.roomConnections.has(client.id)) {
        return {
          ok: false,
          error: {
            code: 'ALREADY_IN_ROOM',
            message: 'Najpierw opuść obecny pokój.',
          },
        };
      }

      const room = this.roomsService.createRoom(player);

      try {
        await client.join(`room:${room.id}`);

        if (!client.connected) {
          throw new Error('Client disconnected during room operation.');
        }
      } catch (error: unknown) {
        this.roomsService.deleteRoom(room.code, room.id);
        throw error;
      }

      this.roomConnections.set(client.id, {
        playerId: player.id,
        roomCode: room.code,
        roomId: room.id,
      });

      return {
        ok: true,
        room: this.broadcastRoomState(client, room),
      };
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        return {
          ok: false,
          error: {
            code: 'UNAUTHORIZED',
            message: 'Sesja wygasła lub została unieważniona.',
          },
        };
      }

      this.logger.error(
        'Błąd obsługi room:create.',
        error instanceof Error ? error.stack : undefined,
      );

      return {
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Nie udało się utworzyć pokoju.',
        },
      };
    } finally {
      this.pendingRoomOperations.delete(client.id);
    }
  }

  @SubscribeMessage('room:join')
  async handleRoomJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ) {
    const cookies = parse(client.handshake.headers.cookie ?? '');

    if (this.pendingRoomOperations.has(client.id)) {
      return {
        ok: false,
        error: {
          code: 'ROOM_OPERATION_PENDING',
          message: 'Operacja na pokoju jest już wykonywana.',
        },
      };
    }

    this.pendingRoomOperations.add(client.id);

    try {
      const player = await this.playerIdentityService.resolve(
        cookies.math_duel_session,
        cookies.math_duel_guest,
      );

      if (!client.connected) {
        return {
          ok: false,
          error: {
            code: 'CLIENT_DISCONNECTED',
            message: 'Połączenie zostało przerwane.',
          },
        };
      }

      this.cleanupExpiredRooms(client.nsp);

      if (this.roomConnections.has(client.id)) {
        return {
          ok: false,
          error: {
            code: 'ALREADY_IN_ROOM',
            message: 'Najpierw opuść obecny pokój.',
          },
        };
      }

      if (
        typeof payload !== 'object' ||
        payload === null ||
        !('code' in payload) ||
        typeof payload.code !== 'string'
      ) {
        throw new RoomJoinError('INVALID_ROOM_CODE');
      }

      const room = this.roomsService.joinRoom(payload.code, player);

      try {
        await client.join(`room:${room.id}`);

        if (!client.connected || room.status === RoomStatus.CLOSED) {
          await client.leave(`room:${room.id}`);
          throw new Error('Room is no longer available.');
        }
      } catch (error: unknown) {
        this.roomsService.rollbackJoin(room.code, player.id, room.id);
        throw error;
      }

      this.roomConnections.set(client.id, {
        playerId: player.id,
        roomCode: room.code,
        roomId: room.id,
      });

      return {
        ok: true,
        room: this.broadcastRoomState(client, room),
      };
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        return {
          ok: false,
          error: {
            code: 'UNAUTHORIZED',
            message: 'Sesja wygasła lub została unieważniona.',
          },
        };
      }

      if (error instanceof RoomJoinError) {
        return {
          ok: false,
          error: {
            code: error.code,
            message: this.getRoomJoinErrorMessage(error.code),
          },
        };
      }

      this.logger.error(
        'Błąd obsługi room:join.',
        error instanceof Error ? error.stack : undefined,
      );

      return {
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Nie udało się dołączyć do pokoju.',
        },
      };
    } finally {
      this.pendingRoomOperations.delete(client.id);
    }
  }

  @SubscribeMessage('room:ready')
  handleRoomReady(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ) {
    return this.updateLobby(client, 'ready', payload);
  }

  @SubscribeMessage('room:settings')
  handleRoomSettings(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ) {
    return this.updateLobby(client, 'settings', payload);
  }

  private async updateLobby(
    client: Socket,
    action: 'ready' | 'settings',
    payload: unknown,
  ) {
    if (this.pendingRoomOperations.has(client.id)) {
      return {
        ok: false,
        error: {
          code: 'ROOM_OPERATION_PENDING',
          message: 'Operacja na pokoju jest już wykonywana.',
        },
      };
    }

    this.pendingRoomOperations.add(client.id);
    try {
      const cookies = parse(client.handshake.headers.cookie ?? '');
      const player = await this.playerIdentityService.resolve(
        cookies.math_duel_session,
        cookies.math_duel_guest,
      );
      this.cleanupExpiredRooms(client.nsp);
      const connection = this.roomConnections.get(client.id);
      if (
        !client.connected ||
        !connection ||
        connection.playerId !== player.id ||
        !client.rooms.has('room:' + connection.roomId)
      ) {
        return {
          ok: false,
          error: {
            code: 'NOT_IN_ROOM',
            message: 'Brak aktywnego połączenia z pokojem.',
          },
        };
      }

      const result = this.roomsService.updateLobby(connection, action, payload);
      if (!result.ok) return result;
      return {
        ok: true,
        room: result.changed
          ? this.broadcastRoomState(client, result.room)
          : this.roomsService.getRoomSnapshot(result.room),
      };
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        return {
          ok: false,
          error: {
            code: 'UNAUTHORIZED',
            message: 'Sesja wygasła lub została unieważniona.',
          },
        };
      }
      this.logger.error(
        'Błąd aktualizacji lobby.',
        error instanceof Error ? error.stack : undefined,
      );
      return {
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Nie udało się zaktualizować lobby.',
        },
      };
    } finally {
      this.pendingRoomOperations.delete(client.id);
    }
  }

  @SubscribeMessage('room:leave')
  async handleRoomLeave(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ) {
    const cookies = parse(client.handshake.headers.cookie ?? '');

    if (this.pendingRoomOperations.has(client.id)) {
      return {
        ok: false,
        error: {
          code: 'ROOM_OPERATION_PENDING',
          message: 'Operacja na pokoju jest już wykonywana.',
        },
      };
    }

    this.pendingRoomOperations.add(client.id);

    try {
      const player = await this.playerIdentityService.resolve(
        cookies.math_duel_session,
        cookies.math_duel_guest,
      );

      if (!client.connected) {
        return {
          ok: false,
          error: {
            code: 'CLIENT_DISCONNECTED',
            message: 'Połączenie zostało przerwane.',
          },
        };
      }

      this.cleanupExpiredRooms(client.nsp);

      if (
        typeof payload !== 'object' ||
        payload === null ||
        !('code' in payload) ||
        typeof payload.code !== 'string'
      ) {
        throw new RoomJoinError('INVALID_ROOM_CODE');
      }

      const code = payload.code.trim().toUpperCase();
      const connection = this.roomConnections.get(client.id);

      if (
        !connection ||
        connection.roomCode !== code ||
        connection.playerId !== player.id
      ) {
        return {
          ok: false,
          error: {
            code: 'ROOM_LEAVE_FAILED',
            message: 'Nie udało się opuścić pokoju.',
          },
        };
      }

      const room = this.roomsService.leaveRoom(
        code,
        player.id,
        connection.roomId,
      );

      if (!room) {
        return {
          ok: false,
          error: {
            code: 'ROOM_LEAVE_FAILED',
            message: 'Nie udało się opuścić pokoju.',
          },
        };
      }

      if (room.status === RoomStatus.CLOSED) {
        this.broadcastRoomState(client, room);

        client.nsp.in(`room:${room.id}`).socketsLeave(`room:${room.id}`);

        for (const [socketId, connection] of this.roomConnections) {
          if (connection.roomId === room.id) {
            this.roomConnections.delete(socketId);
          }
        }
      } else {
        try {
          await client.leave(`room:${room.id}`);
        } catch (error: unknown) {
          client.disconnect(true);
          throw error;
        } finally {
          this.roomConnections.delete(client.id);

          if (!this.isRoomClosed(room)) {
            this.broadcastRoomState(client, room);
          }
        }
      }

      return {
        ok: true,
      };
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        return {
          ok: false,
          error: {
            code: 'UNAUTHORIZED',
            message: 'Sesja wygasła lub została unieważniona.',
          },
        };
      }

      if (error instanceof RoomJoinError) {
        return {
          ok: false,
          error: {
            code: error.code,
            message: this.getRoomJoinErrorMessage(error.code),
          },
        };
      }

      this.logger.error(
        'Błąd obsługi room:leave.',
        error instanceof Error ? error.stack : undefined,
      );

      return {
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Nie udało się opuścić pokoju.',
        },
      };
    } finally {
      this.pendingRoomOperations.delete(client.id);
    }
  }

  private getRoomJoinErrorMessage(code: RoomJoinErrorCode): string {
    const messages: Record<RoomJoinErrorCode, string> = {
      INVALID_ROOM_CODE: 'Nieprawidłowy kod pokoju.',
      ROOM_NOT_FOUND: 'Pokój nie istnieje lub wygasł.',
      ROOM_FULL: 'Pokój jest pełny.',
      ROOM_NOT_JOINABLE: '	Nie można dołączyć do pokoju.',
      ALREADY_IN_ROOM: 'Jesteś już uczestnikiem tego pokoju.',
    };

    return messages[code];
  }

  private broadcastRoomState(client: Socket, room: Room): RoomSnapshot {
    const snapshot = this.roomsService.getRoomSnapshot(room);

    client.nsp.to(`room:${room.id}`).emit('room:state', snapshot);

    return snapshot;
  }

  private cleanupExpiredRooms(namespace: Namespace): void {
    const expiredRooms = this.roomsService.collectExpiredRooms();

    for (const room of expiredRooms) {
      namespace
        .to(`room:${room.id}`)
        .emit('room:state', this.roomsService.getRoomSnapshot(room));

      namespace.in(`room:${room.id}`).socketsLeave(`room:${room.id}`);

      for (const [socketId, connection] of this.roomConnections) {
        if (connection.roomId === room.id) {
          this.roomConnections.delete(socketId);
        }
      }
    }
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer !== undefined) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = undefined;
    }
  }

  private isRoomClosed(room: Room): boolean {
    return room.status === RoomStatus.CLOSED;
  }
}
