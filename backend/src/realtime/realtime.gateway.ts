import { MatchResultsService } from '../games/match-results.service';
import type { Player } from '../auth/player-request';
import { parseAnswer, rejectAnswer } from '../games/game-answer';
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

import { COUNTDOWN_SECONDS } from '../games/game-rules';

const EVENT_BURST = 20;
const REFILL_MS = 50;

interface Countdown {
  room: Room;
  gameId: string;
  timer?: ReturnType<typeof setTimeout>;
}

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
  private readonly countdowns = new Map<string, Countdown>();
  private cleanupTimer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly config: ConfigService,
    private readonly playerIdentityService: PlayerIdentityService,
    private readonly roomsService: RoomsService,
    private readonly results: MatchResultsService,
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
    // Keep the budget on this socket only, before handlers start session lookups.
    let tokens = EVENT_BURST;
    let last = performance.now();
    client.use((packet, next) => {
      const now = performance.now();
      tokens = Math.min(
        EVENT_BURST,
        tokens + Math.max(0, now - last) / REFILL_MS,
      );
      last = now;
      if (tokens >= 1) {
        tokens--;
        next();
        return;
      }
      const ack: unknown = packet.at(-1);
      if (typeof ack === 'function')
        ack(
          rejectAnswer(
            'RATE_LIMITED',
            'Zbyt wiele zdarzeń. Spróbuj ponownie za chwilę.',
          ),
        );
    });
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

    this.cancelCountdown(client.nsp, room, 'DISCONNECTED');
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

  @SubscribeMessage('game:resume')
  async resume(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ) {
    if (this.pendingRoomOperations.has(client.id))
      return rejectAnswer(
        'ROOM_OPERATION_PENDING',
        'Operacja na pokoju jest już wykonywana.',
      );
    this.pendingRoomOperations.add(client.id);
    try {
      const cookies = parse(client.handshake.headers.cookie ?? '');
      const player = await this.playerIdentityService.resolve(
        cookies.math_duel_session,
        cookies.math_duel_guest,
      );
      if (
        !payload ||
        typeof payload !== 'object' ||
        Object.keys(payload).length !== 2 ||
        !('roomId' in payload) ||
        typeof payload.roomId !== 'string' ||
        !payload.roomId.trim() ||
        !('gameId' in payload) ||
        typeof payload.gameId !== 'string' ||
        !payload.gameId.trim()
      )
        return rejectAnswer(
          'INVALID_PAYLOAD',
          'Podaj identyfikatory pokoju i meczu.',
        );
      if (this.roomConnections.has(client.id))
        return rejectAnswer(
          'ALREADY_IN_ROOM',
          'Połączenie jest już przypisane do pokoju.',
        );
      const { roomId, gameId } = payload;
      const clock = this.roomsService.clock;
      const room = clock.activeRoom(roomId, gameId);
      if (!room || !room.players.some((p) => p.id === player.id))
        return rejectAnswer(
          'GAME_NOT_FOUND',
          'Nie znaleziono aktywnego meczu gracza.',
        );
      const channel = 'room:' + roomId;
      if (!client.connected)
        return rejectAnswer(
          'CLIENT_DISCONNECTED',
          'Połączenie zostało przerwane.',
        );
      const restored = await clock.resume(room, gameId, player.id, () => {
        if (!client.connected) return false;
        // The local adapter updates both memberships synchronously.
        client.nsp.in(client.id).socketsJoin(channel);
        if (!client.rooms.has(channel)) return false;
        for (const id of client.nsp.adapter.rooms.get(channel) ?? []) {
          const previous = this.roomConnections.get(id);
          if (previous?.roomId !== roomId || previous.playerId !== player.id)
            continue;
          this.roomConnections.delete(id);
          client.nsp.in(id).socketsLeave(channel);
        }
        this.roomConnections.set(client.id, {
          roomId,
          roomCode: room.code,
          playerId: player.id,
        });
        return true;
      });
      if (!restored) {
        await client.leave(channel);
        return rejectAnswer('GAME_FINISHED', 'Mecz nie jest już aktywny.');
      }
      return {
        ok: true,
        room: this.broadcastRoomState(client, room),
        ...restored,
      };
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException)
        return rejectAnswer('UNAUTHORIZED', 'Brak ważnej sesji gracza.');
      this.logger.error('Błąd przywracania meczu.', error);
      return rejectAnswer('INTERNAL_ERROR', 'Nie udało się przywrócić meczu.');
    } finally {
      this.pendingRoomOperations.delete(client.id);
    }
  }

  @SubscribeMessage('game:answer')
  answer(@ConnectedSocket() client: Socket, @MessageBody() payload: unknown) {
    const connection = this.roomConnections.get(client.id);
    const room = connection && this.roomsService.connectedRoom(connection);
    const isBound = () =>
      client.connected &&
      this.roomConnections.get(client.id) === connection &&
      !!connection &&
      client.rooms.has('room:' + connection.roomId) &&
      this.roomsService.connectedRoom(connection) === room;
    if (!connection || !room || !isBound())
      return rejectAnswer(
        'NOT_IN_ROOM',
        'Brak aktywnego połączenia z pokojem.',
      );
    const input = parseAnswer(payload);
    if (!input)
      return rejectAnswer('INVALID_PAYLOAD', 'Nieprawidłowe dane odpowiedzi.');
    return this.roomsService.clock.answer(
      room,
      connection.playerId,
      input,
      async () => {
        const cookies = parse(client.handshake.headers.cookie ?? '');
        const player = await this.playerIdentityService.resolve(
          cookies.math_duel_session,
          cookies.math_duel_guest,
        );
        return player.id === connection.playerId;
      },
      isBound,
    );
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
      if (result.changed && result.room.status === RoomStatus.READY) {
        const room = await this.startGame(client, result.room, player);
        if (room) return { ok: true, room };

        return {
          ok: false,
          error: {
            code: 'INVALID_STATE',
            message: 'Nie udało się rozpocząć odliczania.',
          },
        };
      }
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

  private participants(namespace: Namespace, room: Room) {
    const channel = 'room:' + room.id;
    const ids = namespace.adapter.rooms.get(channel);
    if (!ids || ids.size !== room.players.length) return;
    const remaining = new Set(room.players.map((p) => p.id));
    const sockets: Socket[] = [];
    for (const id of ids) {
      const socket = namespace.sockets.get(id);
      const binding = this.roomConnections.get(id);
      if (
        !socket?.connected ||
        !socket.rooms.has(channel) ||
        binding?.roomId !== room.id ||
        binding.roomCode !== room.code ||
        !remaining.delete(binding.playerId)
      )
        return;
      sockets.push(socket);
    }
    return sockets;
  }

  private cancelCountdown(namespace: Namespace, room: Room, reason: string) {
    const pending = this.countdowns.get(room.id);
    if (!pending) return;
    this.countdowns.delete(room.id);
    this.roomsService.games.cancelCountdown(room, pending.gameId);
    if (pending.timer) {
      clearTimeout(pending.timer);
      namespace
        .to('room:' + room.id)
        .emit('game:cancelled', { gameId: pending.gameId, reason });
    }
  }

  private async startGame(client: Socket, room: Room, sender: Player) {
    const games = this.roomsService.games;
    const game = games.startCountdown(room);
    if (!game) return;
    const { gameId } = game;
    const namespace = client.nsp;
    const pending: Countdown = { room, gameId };
    this.countdowns.set(room.id, pending);
    // The sender was authenticated in updateLobby. Recheck the first player
    // under the reservation, then verify both bindings again after the await.
    try {
      const peer = this.participants(namespace, room)?.find(
        (s) => s !== client,
      );
      if (!peer) return;
      const cookies = parse(peer.handshake.headers.cookie ?? '');
      const identity = await this.playerIdentityService.resolve(
        cookies.math_duel_session,
        cookies.math_duel_guest,
      );
      if (
        this.countdowns.get(room.id) !== pending ||
        this.roomConnections.get(peer.id)?.playerId !== identity.id ||
        !this.participants(namespace, room)?.includes(peer) ||
        games.reconcileCountdown(room)
      )
        return;

      const seats = room.players.map(({ id, role }) => {
        const player = id === sender.id ? sender : identity;
        return { id, role, userId: player.type === 'user' ? id : null };
      });
      const clock = this.roomsService.clock;
      const start = clock.now() + COUNTDOWN_SECONDS * 1000;
      const serverNow = Date.now();
      const startsAt = serverNow + COUNTDOWN_SECONDS * 1000;
      const state = {
        gameId,
        ...game.settings,
        serverNow,
        startsAt,
        periodEndsAt: startsAt + game.settings.durationSeconds * 1000,
        overtimeCount: game.overtimeCount,
        players: game.players.map(({ id, score, attempts }) => ({
          id,
          score,
          attempts,
        })),
      };
      const activate = () => {
        if (this.countdowns.get(room.id) !== pending) return;
        const remaining = start - clock.now();
        if (remaining > 0) {
          pending.timer = setTimeout(activate, remaining);
          return;
        }
        const sockets = this.participants(namespace, room);
        const active =
          sockets &&
          clock.activate(room, gameId, start, startsAt, (current) => {
            const event =
              current.phase === 'FINISHED' ? 'game:finish' : 'game:state';
            namespace.to('room:' + room.id).emit(event, current);
            if (current.phase === 'FINISHED') {
              void this.results
                .save(room.code, seats, current)
                .catch((error: unknown) => {
                  this.logger.error(
                    'Match save failed gameId=' + gameId,
                    error,
                  );
                });
            }
          });
        if (!sockets || active === undefined) {
          this.cancelCountdown(namespace, room, 'DISCONNECTED');
        } else {
          this.countdowns.delete(room.id);
          if (active === 'FINISHED') {
            this.broadcastRoomState(client, room);
            return;
          }
          games.startQuestions(room, gameId, (playerId, question) => {
            const channel = 'room:' + room.id;
            for (const id of namespace.adapter.rooms.get(channel) ?? []) {
              const binding = this.roomConnections.get(id);
              const socket = namespace.sockets.get(id);
              if (
                binding?.roomId === room.id &&
                binding.playerId === playerId &&
                socket?.connected &&
                socket.rooms.has(channel)
              )
                socket.emit('game:question', question);
            }
          });
        }
        this.broadcastRoomState(client, room);
      };
      const snapshot = this.broadcastRoomState(client, room);
      pending.timer = setTimeout(activate, COUNTDOWN_SECONDS * 1000);
      namespace
        .to('room:' + room.id)
        .emit('game:start', { ...state, phase: game.phase, version: 1 });
      return snapshot;
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
    } finally {
      if (!pending.timer && this.countdowns.get(room.id) === pending) {
        this.cancelCountdown(namespace, room, 'INVALID_SESSION');
        this.broadcastRoomState(client, room);
      }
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

      this.cancelCountdown(client.nsp, room, 'PLAYER_LEFT');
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
      this.cancelCountdown(namespace, room, 'ROOM_EXPIRED');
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
    this.roomsService.clock.destroy();
    for (const { room, gameId, timer } of this.countdowns.values()) {
      if (timer) clearTimeout(timer);
      this.roomsService.games.cancelCountdown(room, gameId);
    }
    this.countdowns.clear();
    if (this.cleanupTimer !== undefined) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = undefined;
    }
  }

  private isRoomClosed(room: Room): boolean {
    return room.status === RoomStatus.CLOSED;
  }
}
