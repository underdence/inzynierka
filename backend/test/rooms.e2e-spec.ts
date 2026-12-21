import type { GameQuestion } from '../src/games/game-lifecycle';
import { RoomsService } from '../src/rooms/rooms.service';
import type { Namespace } from 'socket.io';
import { RealtimeGateway } from '../src/realtime/realtime.gateway';
import { RoomStoreService } from '../src/rooms/room-store.service';
import { RoomStatus } from '../src/rooms/room-status';
import type { RoomSnapshot } from '../src/rooms/room-snapshot';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types';
import request from 'supertest';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { createHash } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/configure-app';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ConfigService } from '@nestjs/config';
import { ThrottlerGuard } from '@nestjs/throttler';

describe('Rooms (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let url: string;
  let namespace: Namespace;

  const origin = 'http://localhost:5173';
  const sockets = new Set<Socket>();
  const guestTokenHashes = new Set<string>();

  it('synchronizes the room state between both players', async () => {
    const host = createSocket(await createGuest());
    const guest = createSocket(await createGuest());

    await Promise.all([connect(host), connect(guest)]);

    const createdStatePromise = waitForRoomState(host);

    const [created, createdState] = await Promise.all([
      host.timeout(3000).emitWithAck('room:create') as Promise<{
        ok: boolean;
        room: {
          id: string;
          code: string;
          hostId: string;
        };
      }>,
      createdStatePromise,
    ]);

    expect(created.ok).toBe(true);
    expect(createdState).toEqual(created.room);

    const hostStatePromise = waitForRoomState(host);
    const guestStatePromise = waitForRoomState(guest);

    const [joined, hostState, guestState] = await Promise.all([
      guest.timeout(3000).emitWithAck('room:join', {
        code: created.room.code,
      }) as Promise<{ ok: boolean; room: unknown }>,
      hostStatePromise,
      guestStatePromise,
    ]);

    expect(joined.ok).toBe(true);

    expect(hostState).toEqual(guestState);
    expect(hostState).toEqual(joined.room);

    expect(hostState).toMatchObject({
      id: created.room.id,
      code: created.room.code,
      status: 'WAITING',
      hostId: created.room.hostId,
      canStart: false,
      players: [
        {
          id: created.room.hostId,
          role: 'HOST',
          isReady: false,
          isConnected: true,
        },
        {
          role: 'GUEST',
          isReady: false,
          isConnected: true,
        },
      ],
    });
  });

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleFixture.createNestApplication();

    app.get(ConfigService).set('FRONTEND_ORIGIN', origin);

    configureApp(app, origin);

    const init = jest.spyOn(app.get(RealtimeGateway), 'afterInit');
    try {
      await app.listen(0, '127.0.0.1');
      namespace = init.mock.calls[0][0];
    } finally {
      init.mockRestore();
    }

    url = await app.getUrl();
    prisma = app.get(PrismaService);
  });

  afterEach(() => {
    for (const socket of sockets) {
      socket.removeAllListeners();
      socket.disconnect();
    }

    sockets.clear();
  });

  afterAll(async () => {
    try {
      if (prisma) {
        await prisma.guestSession.deleteMany({
          where: {
            tokenHash: {
              in: [...guestTokenHashes],
            },
          },
        });
      }
    } finally {
      if (app) {
        await app.close();
      }
    }
  });

  async function createGuest(): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/auth/guest')
      .set('Origin', origin)
      .expect(201);

    const header: unknown = response.headers['set-cookie'];

    if (!Array.isArray(header)) {
      throw new Error('Missing Set-Cookie header');
    }

    const value: unknown = header.find(
      (item: unknown) =>
        typeof item === 'string' && item.startsWith('math_duel_guest='),
    );

    if (typeof value !== 'string') {
      throw new Error('Missing guest cookie');
    }

    const cookie = value.split(';')[0];

    if (!cookie) {
      throw new Error('Empty guest cookie');
    }

    const token = cookie.slice('math_duel_guest='.length);

    guestTokenHashes.add(createHash('sha256').update(token).digest('hex'));

    return cookie;
  }

  function createSocket(cookie?: string): Socket {
    const socket = io(`${url}/realtime`, {
      transports: ['websocket'],
      autoConnect: false,
      reconnection: false,
      extraHeaders: {
        Origin: origin,
        ...(cookie ? { Cookie: cookie } : {}),
      },
    });

    sockets.add(socket);

    return socket;
  }

  function connect(socket: Socket): Promise<void> {
    return new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
      socket.connect();
    });
  }

  function waitForRoomState(socket: Socket): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        socket.off('room:state', handler);
        reject(new Error('Room state timeout'));
      }, 3000);

      function handler(snapshot: unknown): void {
        clearTimeout(timeout);
        resolve(snapshot);
      }

      socket.once('room:state', handler);
    });
  }

  it('creates a room for an authenticated guest', async () => {
    const cookie = await createGuest();
    const socket = createSocket(cookie);

    await connect(socket);

    const result: unknown = await socket
      .timeout(3000)
      .emitWithAck('room:create');

    expect(result).toEqual({
      ok: true,
      room: {
        id: expect.any(String),
        code: expect.stringMatching(/^[A-HJ-NP-Z2-9]{6}$/),
        status: 'WAITING',
        players: [
          {
            id: expect.any(String),
            nickname: expect.any(String),
            role: 'HOST',
            isReady: false,
            isConnected: true,
          },
        ],
        settings: { difficulty: 'easy', durationSeconds: 30 },
        hostId: expect.any(String),
        canStart: false,
      },
    });
  });

  it('rejects a connection without a valid session', async () => {
    const socket = createSocket();

    await expect(connect(socket)).rejects.toThrow();
  });

  it('rejects room creation after logout', async () => {
    const cookie = await createGuest();
    const socket = createSocket(cookie);

    await connect(socket);

    await request(app.getHttpServer())
      .post('/auth/logout')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .expect(204);

    const result: unknown = await socket
      .timeout(3000)
      .emitWithAck('room:create');

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
      },
    });
  });

  async function connectedGuest() {
    const socket = createSocket(await createGuest());
    await connect(socket);
    return socket;
  }

  async function createHostRoom() {
    const host = await connectedGuest();
    const [state, result] = await Promise.all([
      waitForRoomState(host),
      host.timeout(3000).emitWithAck('room:create') as Promise<{
        ok: boolean;
        room: RoomSnapshot;
      }>,
    ]);
    expect(result).toEqual({ ok: true, room: state });
    return { host, room: result.room };
  }

  async function fullRoom() {
    const { host, room } = await createHostRoom();
    const cookie = await createGuest();
    const guest = createSocket(cookie);
    await connect(guest);
    const [hostState, guestState, result] = await Promise.all([
      waitForRoomState(host),
      waitForRoomState(guest),
      guest
        .timeout(3000)
        .emitWithAck('room:join', { code: room.code }) as Promise<{
        ok: boolean;
        room: RoomSnapshot;
      }>,
    ]);
    expect(hostState).toEqual(guestState);
    expect(result).toEqual({ ok: true, room: hostState });
    return { host, guest, room: result.room, cookie };
  }

  function recordStates(socket: Socket) {
    const states: RoomSnapshot[] = [];
    socket.on('room:state', (state: RoomSnapshot) => states.push(state));
    return states;
  }

  // The ACK follows earlier broadcasts on this socket, even for passive observers.
  async function checkConnection(socket: Socket) {
    const result = (await socket
      .timeout(3000)
      .emitWithAck('connection:check')) as {
      ok: boolean;
      player: { id: string };
    };
    expect(result.ok).toBe(true);
    return result.player.id;
  }

  function members(room: RoomSnapshot) {
    return namespace.in(`room:${room.id}`).allSockets();
  }

  describe('room:join', () => {
    it('rejects a third player without broadcasting another state', async () => {
      const { host, guest, room } = await fullRoom();
      const third = await connectedGuest();
      const clients = [host, guest, third];
      const states = clients.map(recordStates);

      const result: unknown = await third
        .timeout(3000)
        .emitWithAck('room:join', { code: room.code });
      expect(result).toMatchObject({ ok: false, error: { code: 'ROOM_FULL' } });
      await Promise.all(clients.map(checkConnection));
      expect(states).toEqual([[], [], []]);
      expect(await members(room)).toEqual(new Set([host.id, guest.id]));
    });

    it('accepts only one join on a double click from one socket', async () => {
      const { host, room } = await createHostRoom();
      const guest = await connectedGuest();
      const hostStates = recordStates(host);
      const guestStates = recordStates(guest);
      const join = () =>
        guest
          .timeout(3000)
          .emitWithAck('room:join', { code: room.code }) as Promise<unknown>;

      const [first, second] = await Promise.all([join(), join()]);
      expect(second).toMatchObject({
        ok: false,
        error: { code: 'ROOM_OPERATION_PENDING' },
      });
      const [guestId] = await Promise.all([
        checkConnection(guest),
        checkConnection(host),
      ]);
      expect(hostStates).toHaveLength(1);
      expect(guestStates).toEqual(hostStates);
      expect(first).toEqual({ ok: true, room: hostStates[0] });
      expect(hostStates[0]).toMatchObject({
        id: room.id,
        players: [room.players[0], { role: 'GUEST', id: guestId }],
      });
    });
    it('joins a second player to a room', async () => {
      const { room } = await createHostRoom();
      const socket = createSocket(await createGuest());

      await connect(socket);

      const result: unknown = await socket
        .timeout(3000)
        .emitWithAck('room:join', { code: room.code });

      expect(result).toMatchObject({
        ok: true,
        room: {
          id: room.id,
          code: room.code,
          status: 'WAITING',
          players: [
            { role: 'HOST' },
            {
              role: 'GUEST',
              isReady: false,
              isConnected: true,
            },
          ],
        },
      });
    });

    it.each([{}, { code: '' }, { code: 'ABC' }])(
      'rejects missing or invalid room code %j',
      async (payload) => {
        const socket = await connectedGuest();
        const states = recordStates(socket);
        const result: unknown = await socket
          .timeout(3000)
          .emitWithAck('room:join', payload);
        expect(result).toMatchObject({
          ok: false,
          error: { code: 'INVALID_ROOM_CODE' },
        });
        await checkConnection(socket);
        expect(states).toEqual([]);
      },
    );
    it('rejects repeated joining by the same player', async () => {
      const { room } = await createHostRoom();
      const socket = createSocket(await createGuest());

      await connect(socket);

      const first: unknown = await socket
        .timeout(3000)
        .emitWithAck('room:join', { code: room.code });

      expect(first).toMatchObject({ ok: true });

      const second: unknown = await socket
        .timeout(3000)
        .emitWithAck('room:join', { code: room.code });

      expect(second).toMatchObject({
        ok: false,
        error: { code: 'ALREADY_IN_ROOM' },
      });
    });

    it('allows only one of two concurrent join attempts', async () => {
      const { host, room } = await createHostRoom();
      const clients = await Promise.all([connectedGuest(), connectedGuest()]);
      const hostStates = recordStates(host);
      const states = clients.map(recordStates);
      const results = await Promise.all(
        clients.map(
          (socket) =>
            socket
              .timeout(3000)
              .emitWithAck('room:join', { code: room.code }) as Promise<{
              ok: boolean;
            }>,
        ),
      );
      const winner = results.findIndex((result) => result.ok);
      expect(winner).toBeGreaterThanOrEqual(0);
      const loser = 1 - winner;
      expect(results[loser]).toMatchObject({
        ok: false,
        error: { code: 'ROOM_FULL' },
      });
      const ids = await Promise.all([...clients, host].map(checkConnection));
      expect(hostStates).toHaveLength(1);
      expect(hostStates[0]).toMatchObject({
        id: room.id,
        players: [room.players[0], { role: 'GUEST', id: ids[winner] }],
      });
      expect(results[winner]).toEqual({ ok: true, room: hostStates[0] });
      expect(states[winner]).toEqual(hostStates);
      expect(states[loser]).toEqual([]);
      expect(await members(room)).toEqual(
        new Set([host.id, clients[winner].id]),
      );
    });
    it('rejects joining after logout', async () => {
      const { room } = await createHostRoom();
      const cookie = await createGuest();
      const socket = createSocket(cookie);

      await connect(socket);

      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .expect(204);

      const result: unknown = await socket
        .timeout(3000)
        .emitWithAck('room:join', { code: room.code });

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'UNAUTHORIZED' },
      });
    });
  });
  async function changeLobby(
    host: Socket,
    guest: Socket,
    sender: Socket,
    event: 'room:ready' | 'room:settings',
    payload: unknown,
  ) {
    const [hostState, guestState, ack] = await Promise.all([
      waitForRoomState(host),
      waitForRoomState(guest),
      sender.timeout(3000).emitWithAck(event, payload) as Promise<{
        ok: boolean;
        room: RoomSnapshot;
      }>,
    ]);
    expect(hostState).toEqual(guestState);
    expect(ack).toEqual({ ok: true, room: hostState });
    return ack.room;
  }

  function gameEvents(socket: Socket) {
    const starts: {
      gameId: string;
      serverNow: number;
      startsAt: number;
      periodEndsAt: number;
    }[] = [];
    const states: unknown[] = [];
    const finishes: unknown[] = [];
    socket.on('game:finish', (value) => finishes.push(value));
    const cancellations: unknown[] = [];
    const questions: GameQuestion[] = [];
    socket.on('game:question', (value: GameQuestion) => questions.push(value));
    socket.on('game:start', (value) => starts.push(value));
    socket.on('game:state', (value) => states.push(value));
    socket.on('game:cancelled', (value) => cancellations.push(value));
    return { starts, states, finishes, cancellations, questions };
  }

  async function readyRoom() {
    const { host, guest } = await fullRoom();
    const events = gameEvents(host);
    await changeLobby(host, guest, host, 'room:ready', { isReady: true });
    const room = await changeLobby(host, guest, guest, 'room:ready', {
      isReady: true,
    });
    expect(room.canStart).toBe(true);
    return { host, guest, room, events };
  }

  describe('lobby readiness', () => {
    it('broadcasts READY once when both sockets declare readiness concurrently', async () => {
      const { host, guest } = await fullRoom();
      const hostStates = recordStates(host);
      const guestStates = recordStates(guest);
      const games = [gameEvents(host), gameEvents(guest)];
      const acks: unknown[] = await Promise.all(
        [host, guest].map(
          (socket) =>
            socket
              .timeout(3000)
              .emitWithAck('room:ready', { isReady: true }) as Promise<unknown>,
        ),
      );
      await Promise.all([checkConnection(host), checkConnection(guest)]);
      expect(hostStates).toMatchObject([
        { status: 'WAITING', canStart: false },
        { status: 'READY', canStart: true },
      ]);
      expect(guestStates).toEqual(hostStates);
      expect(games[0].starts).toHaveLength(1);
      expect(games[0]).toEqual(games[1]);
      expect(acks).toEqual(
        expect.arrayContaining(hostStates.map((room) => ({ ok: true, room }))),
      );
    });

    it('rejects lobby changes during play without broadcasting', async () => {
      const { host, guest, room } = await fullRoom();
      const stored = app.get(RoomStoreService).get(room.code)!;
      const states = [recordStates(host), recordStates(guest)];
      stored.status = RoomStatus.PLAYING;
      try {
        expect(
          await guest
            .timeout(3000)
            .emitWithAck('room:ready', { isReady: true }),
        ).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
        expect(
          await host.timeout(3000).emitWithAck('room:settings', {
            difficulty: 'hard',
            durationSeconds: 60,
          }),
        ).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
        await checkConnection(guest);
        expect(states).toEqual([[], []]);
      } finally {
        stored.status = RoomStatus.WAITING;
      }
    });

    it.each(['HOST', 'GUEST'])(
      'synchronizes both clients when %s is first',
      async (role) => {
        const { host, guest, room, cookie } = await fullRoom();
        const [first, second] =
          role === 'HOST' ? ([host, guest] as const) : ([guest, host] as const);
        const states = [recordStates(host), recordStates(guest)];
        const ready = (sender: Socket, isReady: boolean) =>
          changeLobby(host, guest, sender, 'room:ready', { isReady });
        const events = gameEvents(first);
        const other = gameEvents(second);
        const { host: outsider } = await createHostRoom();
        const isolated = gameEvents(outsider);
        first.emit('game:start', { gameId: 'fake' });
        const waiting = await ready(first, true);
        expect(events.starts).toHaveLength(0);
        expect(waiting).toEqual({
          ...room,
          players: room.players.map((member) => ({
            ...member,
            isReady: member.role === role,
          })),
        });
        const both = await ready(second, true);
        expect(both).toEqual({
          ...room,
          status: 'READY',
          canStart: true,
          players: room.players.map((member) => ({ ...member, isReady: true })),
        });
        expect(
          await second
            .timeout(3000)
            .emitWithAck('room:ready', { isReady: true }),
        ).toEqual({ ok: true, room: both });
        for (const ack of [
          await second
            .timeout(3000)
            .emitWithAck('room:ready', { isReady: false }),
          await first.timeout(3000).emitWithAck('room:settings', {
            difficulty: 'hard',
            durationSeconds: 90,
          }),
        ])
          expect(ack).toMatchObject({
            ok: false,
            error: { code: 'INVALID_STATE' },
          });
        expect(events.starts).toHaveLength(1);
        expect(events.questions).toEqual([]);
        const [start] = events.starts;
        expect(
          await first.timeout(3000).emitWithAck('game:answer', {
            gameId: start.gameId,
            questionId: 'q',
            attemptId: 'a',
            answer: 0,
          }),
        ).toMatchObject({ error: { code: 'INVALID_STATE' } });
        expect(start).toEqual({
          gameId: expect.any(String),
          phase: 'COUNTDOWN',
          version: 1,
          ...room.settings,
          overtimeCount: 0,
          serverNow: expect.any(Number),
          startsAt: start.serverNow + 3000,
          periodEndsAt: start.startsAt + room.settings.durationSeconds * 1000,
          players: room.players.map(({ id }) => ({
            id,
            score: 0,
            attempts: 0,
          })),
        });
        expect(other).toEqual(events);
        await Promise.all(
          [first, second].map(
            (socket) =>
              new Promise<void>((resolve) =>
                socket.once('game:state', () => resolve()),
              ),
          ),
        );
        await Promise.all([checkConnection(first), checkConnection(second)]);
        expect(events.states).toEqual([
          {
            ...start,
            phase: 'ACTIVE',
            version: 2,
            serverNow: expect.any(Number),
          },
        ]);
        expect(
          (events.states[0] as { serverNow: number }).serverNow,
        ).toBeGreaterThanOrEqual(start.startsAt);
        expect(other).toEqual(events);
        const shape = {
          gameId: start.gameId,
          questionId: expect.any(String),
          operation: expect.stringMatching(
            /^(addition|subtraction|multiplication|division)$/,
          ),
          left: expect.any(Number),
          right: expect.any(Number),
        };
        expect(events.questions).toEqual([{ ...shape, index: 1 }]);

        const clock = app.get(RoomsService).clock;
        const { left, right, operation, questionId } = events.questions[0];
        const answer = {
          addition: left + right,
          subtraction: left - right,
          multiplication: left * right,
          division: left / right,
        }[operation];
        const send = (
          socket: Socket,
          attemptId: string,
          fields: Record<string, unknown> = {},
        ) =>
          socket.timeout(3000).emitWithAck('game:answer', {
            gameId: start.gameId,
            questionId,
            attemptId,
            answer,
            ...fields,
          }) as Promise<unknown>;
        for (const extra of [
          { score: 1 },
          { playerId: room.players[1].id },
          { answer: '   ' },
          { attemptId: '' },
        ])
          expect(await send(first, 'miss', extra)).toMatchObject({
            error: { code: 'INVALID_PAYLOAD' },
          });
        expect(await send(first, 'miss', { gameId: 'wrong' })).toMatchObject({
          error: { code: 'GAME_NOT_FOUND' },
        });
        const miss = () => send(first, 'miss', { answer: answer + 1 });
        expect(await Promise.all([miss(), miss()])).toMatchObject([
          { ok: true, correct: false, score: 0, attempts: 1 },
          { ok: false, error: { code: 'DUPLICATE_ATTEMPT' } },
        ]);
        expect(
          await send(first, 'retry', { answer: answer + 1 }),
        ).toMatchObject({ ok: true, correct: false, score: 0, attempts: 2 });
        expect(events.questions).toHaveLength(1);
        expect(await send(first, 'hit')).toEqual({
          ok: true,
          attemptId: 'hit',
          correct: true,
          score: 1,
          attempts: 3,
        });
        expect(await send(first, 'hit')).toMatchObject({
          error: { code: 'DUPLICATE_ATTEMPT' },
        });
        expect(await send(first, 'old')).toMatchObject({
          error: { code: 'STALE_QUESTION' },
        });
        await Promise.all([checkConnection(first), checkConnection(second)]);
        expect(events.questions).toEqual([
          other.questions[0],
          { ...shape, index: 2 },
        ]);
        expect(events.questions[1].questionId).not.toBe(
          events.questions[0].questionId,
        );
        expect(other.questions).toHaveLength(1);

        expect(
          await send(second, 'hit', {
            questionId: events.questions[1].questionId,
          }),
        ).toMatchObject({ error: { code: 'STALE_QUESTION' } });
        expect(await send(second, 'hit')).toMatchObject({
          ok: true,
          score: 1,
          attempts: 1,
        });
        const afterDeadline =
          clock.now() + room.settings.durationSeconds * 1000 + 1;
        const now = jest.spyOn(clock, 'now').mockReturnValue(afterDeadline);
        try {
          expect(
            await send(first, 'overtime', {
              questionId: events.questions[1].questionId,
              answer: 999999,
            }),
          ).toMatchObject({ ok: true, correct: false, score: 1, attempts: 4 });
          await Promise.all(
            [host, guest, outsider].map((socket) => checkConnection(socket)),
          );
          await request(app.getHttpServer())
            .post('/auth/logout')
            .set('Origin', origin)
            .set('Cookie', cookie)
            .expect(204);
          expect(await send(guest, 'after-logout')).toMatchObject({
            error: { code: 'UNAUTHORIZED' },
          });
          await checkConnection(host);
          const progress = (
            version: number,
            score: number,
            attempts: number,
            peerScore: number,
          ) => {
            const overtime = version >= 7;
            return {
              ...start,
              phase: overtime ? 'OVERTIME' : 'ACTIVE',
              version,
              serverNow: expect.any(Number),
              overtimeCount: overtime ? 1 : 0,
              periodEndsAt: start.periodEndsAt + (overtime ? 5000 : 0),
              players: room.players.map(({ id, role: memberRole }) =>
                memberRole === role
                  ? { id, score, attempts }
                  : { id, score: peerScore, attempts: peerScore },
              ),
            };
          };
          expect(events.states).toEqual([
            progress(2, 0, 0, 0),
            progress(3, 0, 1, 0),
            progress(4, 0, 2, 0),
            progress(5, 1, 3, 0),
            progress(6, 1, 3, 1),
            progress(7, 1, 3, 1),
            progress(8, 1, 4, 1),
          ]);
          expect(other.states).toEqual(events.states);
          expect(events.finishes).toEqual([]);
          expect(other.finishes).toEqual([]);
          expect(isolated).toEqual({
            finishes: [],
            starts: [],
            states: [],
            questions: [],
            cancellations: [],
          });
        } finally {
          now.mockRestore();
        }
        for (const received of states)
          expect(received).toEqual([
            waiting,
            both,
            { ...both, status: 'PLAYING', canStart: false },
          ]);
      },
    );

    it('rejects a second socket with the same cookie and malformed readiness', async () => {
      const cookie = await createGuest();
      const host = createSocket(cookie);
      const other = createSocket(cookie);
      await Promise.all([connect(host), connect(other)]);
      await host.timeout(3000).emitWithAck('room:create');
      const states = recordStates(host);
      expect(
        await other.timeout(3000).emitWithAck('game:answer', {
          gameId: 'g',
          questionId: 'q',
          attemptId: 'a',
          answer: 0,
        }),
      ).toMatchObject({ error: { code: 'NOT_IN_ROOM' } });
      expect(
        await other.timeout(3000).emitWithAck('room:ready', { isReady: true }),
      ).toMatchObject({ ok: false, error: { code: 'NOT_IN_ROOM' } });
      for (const payload of [
        null,
        {},
        true,
        { isReady: 'true' },
        { isReady: 1 },
      ]) {
        expect(
          await host.timeout(3000).emitWithAck('room:ready', payload),
        ).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
      }
      expect(states).toEqual([]);
    });

    it('only resets readiness on a valid change by the host', async () => {
      const { host, guest } = await fullRoom();
      const room = await changeLobby(host, guest, guest, 'room:ready', {
        isReady: true,
      });
      const states = [recordStates(host), recordStates(guest)];
      const settings = { difficulty: 'hard', durationSeconds: 90 };
      expect(
        await guest.timeout(3000).emitWithAck('room:settings', settings),
      ).toMatchObject({ ok: false, error: { code: 'NOT_HOST' } });
      for (const payload of [
        { ...settings, difficulty: 'invalid' },
        { ...settings, durationSeconds: 120 },
        { difficulty: 'easy' },
      ]) {
        expect(
          await host.timeout(3000).emitWithAck('room:settings', payload),
        ).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
      }
      expect(
        await host.timeout(3000).emitWithAck('room:settings', room.settings),
      ).toEqual({ ok: true, room });
      const changed = await changeLobby(
        host,
        guest,
        host,
        'room:settings',
        settings,
      );
      expect(changed).toEqual({
        ...room,
        settings,
        status: 'WAITING',
        canStart: false,
        players: room.players.map((member) => ({ ...member, isReady: false })),
      });
      expect(states).toEqual([[changed], [changed]]);
    });
  });

  it('delivers the same finish once to both players and rejects later answers', async () => {
    const { host, guest, room, events } = await readyRoom();
    const peer = gameEvents(guest);
    await Promise.all(
      [host, guest].map(
        (socket) =>
          new Promise<void>((resolve) =>
            socket.once('game:state', () => resolve()),
          ),
      ),
    );
    const outsider = (await fullRoom()).host;
    const isolated = gameEvents(outsider);
    const [start] = events.starts;
    const clock = app.get(RoomsService).clock;
    const now = jest
      .spyOn(clock, 'now')
      .mockReturnValue(clock.now() + room.settings.durationSeconds * 1000 + 1);
    try {
      for (const socket of [host, guest]) {
        expect(
          await socket.timeout(3000).emitWithAck('game:answer', {
            gameId: start.gameId,
            questionId: events.questions[0].questionId,
            attemptId: 'late',
            answer: 0,
          }),
        ).toMatchObject({ error: { code: 'GAME_FINISHED' } });
      }
      await Promise.all(
        [host, guest, outsider].map((socket) => checkConnection(socket)),
      );
      expect(events.finishes).toEqual([
        {
          ...start,
          phase: 'FINISHED',
          version: 3,
          serverNow: expect.any(Number),
          winnerId: null,
          reason: 'INACTIVITY',
          overtimeSeconds: 0,
          totalSeconds: room.settings.durationSeconds,
        },
      ]);
      expect(peer.finishes).toEqual(events.finishes);
      expect(isolated.finishes).toEqual([]);
      expect(events.states).toHaveLength(1);
      expect(peer.states).toEqual(events.states);
    } finally {
      now.mockRestore();
    }
  });

  describe('lobby departures', () => {
    it('keeps only the host waiting when the guest leaves', async () => {
      const { host, guest, room, events } = await readyRoom();
      const states = recordStates(guest);
      const [state, ack] = await Promise.all([
        waitForRoomState(host),
        guest
          .timeout(3000)
          .emitWithAck('room:leave', { code: room.code }) as Promise<unknown>,
      ]);
      expect(ack).toEqual({ ok: true });
      expect(state).toEqual({
        ...room,
        status: 'WAITING',
        players: [{ ...room.players[0], isReady: false }],
        canStart: false,
      });
      expect(await members(room)).toEqual(new Set([host.id]));
      expect(events.cancellations).toEqual([
        { gameId: events.starts[0].gameId, reason: 'PLAYER_LEFT' },
      ]);
      await checkConnection(guest);
      expect(states).toEqual([]);
    });

    it('broadcasts CLOSED and clears the channel when the host leaves', async () => {
      const { host, guest, room } = await readyRoom();
      expect(await members(room)).toEqual(new Set([host.id, guest.id]));
      const [hostState, guestState, ack] = await Promise.all([
        waitForRoomState(host),
        waitForRoomState(guest),
        host
          .timeout(3000)
          .emitWithAck('room:leave', { code: room.code }) as Promise<unknown>,
      ]);
      expect(ack).toEqual({ ok: true });
      expect(hostState).toEqual({ ...room, status: 'CLOSED', canStart: false });
      expect(guestState).toEqual(hostState);
      expect(await members(room)).toEqual(new Set());
      for (const socket of [host, guest]) {
        const result: unknown = await socket
          .timeout(3000)
          .emitWithAck('room:join', { code: room.code });
        expect(result).toMatchObject({
          ok: false,
          error: { code: 'ROOM_NOT_FOUND' },
        });
      }
    });

    it.each(['HOST', 'GUEST'])(
      'keeps a disconnected %s in the lobby',
      async (role) => {
        const { host, guest, room } = await readyRoom();
        const [departing, remaining] =
          role === 'HOST' ? [host, guest] : [guest, host];
        const events = gameEvents(remaining);
        const state = waitForRoomState(remaining);
        departing.disconnect();
        expect(await state).toEqual({
          ...room,
          status: 'WAITING',
          canStart: false,
          players: room.players.map((player) =>
            player.role === role
              ? { ...player, isConnected: false, isReady: false }
              : { ...player, isReady: false },
          ),
        });
        expect(events.cancellations).toEqual([
          { gameId: expect.any(String), reason: 'DISCONNECTED' },
        ]);
        expect(await members(room)).toEqual(new Set([remaining.id]));
      },
    );
  });
});
