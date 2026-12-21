import { MatchResultsService } from '../src/games/match-results.service';
import { SessionService } from '../src/auth/session.service';
import { QUESTION_RULES } from '../src/games/game-rules';
import type { GameQuestion } from '../src/games/game-lifecycle';
import { RoomsService } from '../src/rooms/rooms.service';
import type { Namespace } from 'socket.io';
import { RealtimeGateway } from '../src/realtime/realtime.gateway';
import { RoomStoreService } from '../src/rooms/room-store.service';
import { RoomStatus } from '../src/rooms/room-status';
import type { RoomSnapshot } from '../src/rooms/room-snapshot';
import { Test } from '@nestjs/testing';
import { Logger, type INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types';
import request from 'supertest';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { createHash, randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/configure-app';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ConfigService } from '@nestjs/config';
import { ThrottlerGuard } from '@nestjs/throttler';

// Use a writable copy so the test can control only the frozen generator binding.
jest.mock('../src/games/game-rules', () => {
  const rules = jest.requireActual<typeof import('../src/games/game-rules')>(
    '../src/games/game-rules',
  );
  return { ...rules, QUESTION_RULES: { ...rules.QUESTION_RULES } };
});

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

  async function startApp() {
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
  }
  beforeAll(startApp);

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

  async function connectedPlayer(cookie?: string) {
    const socket = createSocket(cookie ?? (await createGuest()));
    await connect(socket);
    return socket;
  }

  async function createHostRoom(cookie?: string) {
    const host = await connectedPlayer(cookie);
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

  async function fullRoom(hostCookie?: string, guestCookie?: string) {
    const { host, room } = await createHostRoom(hostCookie);
    const cookie = guestCookie ?? (await createGuest());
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
      const third = await connectedPlayer();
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
      const guest = await connectedPlayer();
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
        const socket = await connectedPlayer();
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
      const clients = await Promise.all([connectedPlayer(), connectedPlayer()]);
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

  describe('full duel', () => {
    const tasks = [
      { operation: 'addition', left: 5, right: 3, answer: 8 },
      { operation: 'subtraction', left: 15, right: 6, answer: 9 },
      { operation: 'multiplication', left: 3, right: 4, answer: 12 },
      { operation: 'division', left: 18, right: 3, answer: 6 },
    ] as const;

    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    const accounts: string[] = [];
    const games: string[] = [];
    async function account() {
      const id = randomUUID();
      await prisma.user.create({
        data: {
          id,
          email: id + '@example.test',
          nickname: id,
          nicknameKey: id,
          passwordHash: 'NO_LOGIN',
        },
      });
      accounts.push(id);
      const { token } = await app.get(SessionService).create(id);
      return 'math_duel_session=' + token;
    }
    afterEach(async () => {
      await prisma.match.deleteMany({
        where: { gameId: { in: games.splice(0) } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: accounts.splice(0) } },
      });
    });
    function history(cookie: string) {
      return request(app.getHttpServer())
        .get('/matches/history')
        .set('Cookie', cookie);
    }

    it('restricts match history to accounts and returns an empty list initially', async () => {
      await request(app.getHttpServer()).get('/matches/history').expect(401);
      await history('math_duel_session=invalid').expect(401);
      await history(await createGuest()).expect(403);
      await history(await account())
        .expect('Cache-Control', 'no-store')
        .expect(200, []);
    });

    it('limits match history to 20 with descending gameId for identical finish times', async () => {
      const cookie = await account();
      const ids = Array.from({ length: 21 }, () => randomUUID()).sort();
      games.push(...ids);
      for (const gameId of ids) {
        await prisma.match.create({
          data: {
            gameId,
            roomCode: 'ABCDEF',
            difficulty: 'easy',
            durationSeconds: 30,
            totalSeconds: 30,
            reason: 'INACTIVITY',
            startedAt: new Date(0),
            finishedAt: new Date(30000),
            participants: {
              create: [
                { role: 'HOST', userId: accounts[0], score: 0, attempts: 0 },
                { role: 'GUEST', score: 0, attempts: 0 },
              ],
            },
          },
        });
      }
      const response = await history(cookie).expect(200);
      expect(response.body).toEqual(
        ids
          .reverse()
          .slice(0, 20)
          .map((gameId) => expect.objectContaining({ gameId })),
      );
    });

    function stored(gameId: string) {
      return prisma.match.findUnique({
        where: { gameId },
        include: { participants: true },
      });
    }

    async function play(
      durationSeconds = 30,
      hostCookie?: string,
      guestCookie?: string,
    ) {
      const { host, guest } = await fullRoom(hostCookie, guestCookie);
      const service = app.get(MatchResultsService);
      const original = service.save.bind(service);
      const save = jest.spyOn(service, 'save');
      const a = gameEvents(host);
      const b = gameEvents(guest);
      if (durationSeconds !== 30)
        await changeLobby(host, guest, host, 'room:settings', {
          difficulty: 'easy',
          durationSeconds,
        });
      const generate = jest.spyOn(QUESTION_RULES, 'generate');
      for (const [i, task] of tasks.entries())
        generate.mockReturnValueOnce({
          ...task,
          id: 'q' + (i + 1),
          difficulty: 'easy',
        });

      // Keep socket I/O and database callbacks on the real event loop.
      jest.useFakeTimers({
        doNotFake: [
          'nextTick',
          'setImmediate',
          'clearImmediate',
          'queueMicrotask',
          'hrtime',
          'Date',
        ],
      });
      await changeLobby(host, guest, guest, 'room:ready', { isReady: true });
      const room = await changeLobby(host, guest, host, 'room:ready', {
        isReady: true,
      });
      const sync = () =>
        Promise.all(
          [host, guest].filter((s) => s.connected).map(checkConnection),
        );
      await sync();
      expect(a.starts).toHaveLength(1);
      const [start] = a.starts;
      const { gameId, startsAt } = start;
      games.push(gameId);
      const [first, second] = room.players;
      const players = (x: number, y: number, triesX = x, triesY = y) => [
        { id: first.id, score: x, attempts: triesX },
        { id: second.id, score: y, attempts: triesY },
      ];
      expect(start).toMatchObject({
        phase: 'COUNTDOWN',
        version: 1,
        difficulty: 'easy',
        durationSeconds,
        startsAt: start.serverNow + 3000,
        periodEndsAt: startsAt + durationSeconds * 1000,
        players: players(0, 0),
      });
      jest.advanceTimersByTime(2999);
      await sync();
      expect(b).toEqual(a);
      expect(a.questions).toEqual([]);
      expect(a.states).toEqual([]);
      jest.advanceTimersByTime(1);
      await sync();
      expect(a.states).toEqual([
        { ...start, phase: 'ACTIVE', serverNow: startsAt, version: 2 },
      ]);
      expect(b).toEqual(a);

      function questions(count: number) {
        return tasks.slice(0, count).map(({ operation, left, right }, i) => ({
          gameId,
          questionId: 'q' + (i + 1),
          index: i + 1,
          operation,
          left,
          right,
        }));
      }
      expect(a.questions).toEqual(questions(1));
      let elapsed = 0;
      function at(ms: number) {
        jest.advanceTimersByTime(ms - elapsed);
        elapsed = ms;
      }
      async function answer(
        socket: Socket,
        ms: number,
        answer: number | string,
        attemptId = String(ms),
      ) {
        at(ms);
        const events = socket === host ? a : b;
        const questionId = events.questions.at(-1)!.questionId;
        return socket.timeout(3000).emitWithAck('game:answer', {
          gameId,
          questionId,
          attemptId,
          answer,
        }) as Promise<unknown>;
      }
      async function finish(
        seconds: number,
        reason: string,
        result: ReturnType<typeof players>,
        winnerId: string | null = null,
      ) {
        at(seconds * 1000 + 1);
        await sync();
        const extra = seconds - durationSeconds;
        expect(a.finishes).toEqual([
          {
            ...start,
            phase: 'FINISHED',
            version: a.states.length + 2,
            serverNow: startsAt + seconds * 1000 + 1,
            periodEndsAt: startsAt + seconds * 1000,
            overtimeCount: extra / 5,
            overtimeSeconds: extra,
            totalSeconds: seconds,
            players: result,
            winnerId,
            reason,
          },
        ]);
        if (guest.connected) {
          expect(b.states).toEqual(a.states);
          expect(b.finishes).toEqual(a.finishes);
        }
      }
      return {
        room,
        a,
        b,
        host,
        guest,
        at,
        answer,
        sync,
        finish,
        players,
        questions,
        start,
        save,
        original,
        saved: async () => {
          expect(save).toHaveBeenCalledTimes(1);
          await save.mock.results[0].value;
          return stored(gameId);
        },
        winner: first.id,
      };
    }

    function resume(socket: Socket, roomId: string, gameId: string) {
      return socket
        .timeout(3000)
        .emitWithAck('game:resume', { roomId, gameId }) as Promise<unknown>;
    }

    it('replaces a live host binding and delivers subsequent questions only to the new socket', async () => {
      const cookie = await account();
      const {
        room,
        start,
        host,
        guest,
        a,
        b,
        answer,
        at,
        questions,
        players,
        saved,
      } = await play(30, cookie);
      const replacement = createSocket(cookie);
      const events = gameEvents(replacement);
      await connect(replacement);
      expect(
        await host.emitWithAck('room:leave', { code: room.code }),
      ).toMatchObject({ ok: false });
      expect(await answer(host, 1000, 8)).toMatchObject({ correct: true });
      at(12000);
      expect(await resume(replacement, room.id, start.gameId)).toMatchObject({
        ok: true,
        room: {
          id: room.id,
          players: [{ role: 'HOST', isConnected: true }, { role: 'GUEST' }],
        },
        state: {
          phase: 'ACTIVE',
          players: players(1, 0),
          serverNow: start.startsAt + 12000,
          periodEndsAt: start.periodEndsAt,
        },
        question: questions(2)[1],
      });
      expect(await answer(host, 12001, 9)).toMatchObject({
        error: { code: 'NOT_IN_ROOM' },
      });
      expect(
        namespace.sockets.get(host.id!)!.rooms.has('room:' + room.id),
      ).toBe(false);
      const old = namespace.sockets.get(host.id!)!;
      const gone = new Promise<void>((resolve) =>
        old.once('disconnect', () => resolve()),
      );
      host.disconnect();
      await gone;
      expect(
        await replacement.emitWithAck('game:answer', {
          gameId: start.gameId,
          questionId: 'q2',
          attemptId: 'second',
          answer: 9,
        }),
      ).toMatchObject({ correct: true, score: 2 });
      expect(events.questions).toEqual(questions(3).slice(2));
      expect(a.questions).toEqual(questions(2));
      expect(b.questions).toEqual(questions(1));
      at(30001);
      await checkConnection(guest);
      expect(await saved()).toMatchObject({ winnerRole: 'HOST' });
    });

    it('restores Q3 with two seconds left in overtime two and refuses a late return', async () => {
      const cookie = await createGuest();
      const {
        room,
        start,
        host,
        guest,
        answer,
        at,
        players,
        questions,
        finish,
        winner,
        saved,
      } = await play(30, await account(), cookie);
      await answer(host, 2000, 8);
      await answer(guest, 3000, 7);
      await answer(guest, 30000, 8);
      await answer(host, 31000, 9);
      await answer(guest, 35000, 9);
      at(36000);
      const offline = waitForRoomState(host);
      guest.disconnect();
      expect(await offline).toMatchObject({
        players: [{ isConnected: true }, { isConnected: false }],
      });
      await answer(host, 37000, 12);
      at(38000);
      const back = createSocket(cookie);
      const events = gameEvents(back);
      await connect(back);
      const result = await resume(back, room.id, start.gameId);
      expect(result).toMatchObject({
        ok: true,
        room: {
          players: [{ role: 'HOST' }, { role: 'GUEST', isConnected: true }],
        },
        state: {
          gameId: start.gameId,
          phase: 'OVERTIME',
          overtimeCount: 2,
          players: players(3, 2, 3, 3),
          serverNow: start.startsAt + 38000,
          periodEndsAt: start.startsAt + 40000,
        },
        question: questions(3)[2],
      });
      expect(result).toMatchObject({ state: events.states.at(-1) });
      expect(await answer(back, 39000, 11, '3000')).toMatchObject({
        error: { code: 'DUPLICATE_ATTEMPT' },
      });
      expect(await answer(back, 40000, 11)).toMatchObject({
        correct: false,
        attempts: 4,
      });
      await finish(40, 'SCORE', players(3, 2, 3, 4), winner);
      await checkConnection(back);
      expect(events.finishes).toHaveLength(1);
      const late = createSocket(cookie);
      await connect(late);
      expect(await resume(late, room.id, start.gameId)).toMatchObject({
        ok: false,
      });
      expect(await saved()).toMatchObject({
        winnerRole: 'HOST',
        totalSeconds: 40,
      });
    });

    it('reserves the seat, rechecks sessions and preserves inactivity after both went offline', async () => {
      const cookie = await account();
      const outsider = createSocket(await createGuest());
      const revoked = createSocket(cookie);
      await Promise.all([connect(outsider), connect(revoked)]);
      const { room, start, host, guest, answer, at, saved } = await play(
        30,
        cookie,
      );
      await answer(host, 5000, 0);
      for (const socket of [host, guest]) {
        const peer = namespace.sockets.get(socket.id!)!;
        const gone = new Promise<void>((resolve) =>
          peer.once('disconnect', () => resolve()),
        );
        socket.disconnect();
        await gone;
      }
      await app.get(SessionService).revoke(cookie.split('=')[1]);
      expect(await resume(revoked, room.id, start.gameId)).toMatchObject({
        error: { code: 'UNAUTHORIZED' },
      });
      expect(await resume(outsider, room.id, start.gameId)).toMatchObject({
        ok: false,
      });
      expect(
        await outsider.emitWithAck('room:join', { code: room.code }),
      ).toMatchObject({ error: { code: 'ROOM_FULL' } });
      const { token } = await app.get(SessionService).create(accounts[0]);
      const back = createSocket('math_duel_session=' + token);
      const events = gameEvents(back);
      await connect(back);
      expect(await resume(back, randomUUID(), start.gameId)).toMatchObject({
        ok: false,
      });
      expect(await resume(back, room.id, randomUUID())).toMatchObject({
        ok: false,
      });
      expect(
        await back.emitWithAck('game:resume', {
          roomId: room.id,
          gameId: start.gameId,
          playerId: accounts[0],
        }),
      ).toMatchObject({ error: { code: 'INVALID_PAYLOAD' } });
      at(29999);
      expect(await resume(back, room.id, start.gameId)).toMatchObject({
        ok: true,
      });
      at(35001);
      await checkConnection(back);
      expect(events.finishes).toMatchObject([
        { reason: 'INACTIVITY', overtimeCount: 1 },
      ]);
      expect(await saved()).toMatchObject({
        reason: 'INACTIVITY',
        totalSeconds: 35,
      });
    });

    it('wins in regulation and rejects the correction one millisecond late', async () => {
      const { host, guest, answer, a, b, finish, players, winner, questions } =
        await play();
      expect(await answer(host, 29999, 8)).toMatchObject({
        correct: true,
        score: 1,
      });
      expect(await answer(guest, 30000, 7)).toMatchObject({
        correct: false,
        attempts: 1,
      });
      expect(await answer(guest, 30001, 8)).toMatchObject({
        error: { code: 'GAME_FINISHED' },
      });
      await finish(30, 'SCORE', players(1, 0, 1, 1), winner);
      expect(a.states).toHaveLength(3);
      expect(a.questions).toEqual(questions(2));
      expect(b.questions).toEqual(questions(1));
    });

    it('plays two full overtimes with a duplicate, a correction and a 3-2 finish', async () => {
      const hostCookie = await account();
      const guestCookie = await account();
      const outsider = await account();
      const {
        host,
        guest,
        answer,
        a,
        b,
        finish,
        players,
        winner,
        questions,
        start,
        at,
        sync,
        save: concurrent,
        original,
      } = await play(30, hostCookie, guestCookie);
      concurrent.mockImplementation(async (...args) => {
        await Promise.all([original(...args), original(...args)]);
      });
      expect(await answer(host, 2000, '08')).toMatchObject({
        correct: true,
        score: 1,
      });
      expect(await answer(guest, 3000, 7, 'miss')).toMatchObject({
        correct: false,
        attempts: 1,
      });
      expect(await answer(guest, 4000, 7, 'miss')).toMatchObject({
        error: { code: 'DUPLICATE_ATTEMPT' },
      });
      expect(await answer(guest, 30000, 8)).toMatchObject({
        correct: true,
        attempts: 2,
      });
      at(30001);
      await sync();
      expect(concurrent).not.toHaveBeenCalled();
      expect(await stored(start.gameId)).toBeNull();
      await history(hostCookie).expect(200, []);
      expect(await answer(host, 31000, 9)).toMatchObject({
        correct: true,
        score: 2,
      });
      expect(await answer(guest, 35000, 9)).toMatchObject({
        correct: true,
        score: 2,
      });
      at(35001);
      await sync();
      expect(concurrent).not.toHaveBeenCalled();
      expect(await stored(start.gameId)).toBeNull();
      await history(guestCookie).expect(200, []);
      expect(await answer(host, 37000, 12)).toMatchObject({
        correct: true,
        score: 3,
      });
      expect(await answer(guest, 40000, 11)).toMatchObject({
        correct: false,
        attempts: 4,
      });
      expect(await answer(guest, 40001, 12)).toMatchObject({
        error: { code: 'GAME_FINISHED' },
      });
      await finish(40, 'SCORE', players(3, 2, 3, 4), winner);
      expect(concurrent).toHaveBeenCalledTimes(1);
      await concurrent.mock.results[0].value;
      const row = await stored(start.gameId);
      const details = {
        gameId: start.gameId,
        finishedAt: new Date(start.startsAt + 40000).toISOString(),
        difficulty: 'easy',
        durationSeconds: 30,
        overtimeCount: 2,
        overtimeSeconds: 10,
        totalSeconds: 40,
        reason: 'SCORE',
      };
      const hostStats = { score: 3, attempts: 3 };
      const guestStats = { score: 2, attempts: 4 };
      await history(hostCookie)
        .expect('Cache-Control', 'no-store')
        .expect(200, [
          { ...details, outcome: 'WIN', ...hostStats, opponent: guestStats },
        ]);
      await history(guestCookie).expect(200, [
        { ...details, outcome: 'LOSS', ...guestStats, opponent: hostStats },
      ]);
      await history(outsider)
        .query({ userId: accounts[0], gameId: start.gameId })
        .expect(200, []);
      expect(row).toMatchObject({
        winnerRole: 'HOST',
        reason: 'SCORE',
        overtimeCount: 2,
        overtimeSeconds: 10,
        totalSeconds: 40,
        startedAt: new Date(start.startsAt),
        finishedAt: new Date(start.startsAt + 40000),
      });
      expect(row?.participants).toHaveLength(2);
      expect(row?.participants).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'HOST',
            userId: accounts[0],
            score: 3,
            attempts: 3,
          }),
          expect.objectContaining({
            role: 'GUEST',
            userId: accounts[1],
            score: 2,
            attempts: 4,
          }),
        ]),
      );
      const [code, seats, result] = concurrent.mock.calls[0];
      await expect(
        original(code, seats, {
          ...result,
          players: result.players.map((p) => ({
            ...p,
            attempts: p.attempts + 1,
          })),
        }),
      ).rejects.toThrow('Different result');
      expect(await stored(start.gameId)).toEqual(row);
      expect(a.questions).toEqual(questions(4));
      expect(b.questions).toEqual(questions(3));
      const timeline = [
        [0, 0, 0, 0, 0],
        [2000, 0, 1, 0, 0],
        [3000, 0, 1, 0, 1],
        [30000, 0, 1, 1, 2],
        [30001, 1, 1, 1, 2],
        [31000, 1, 2, 1, 2],
        [35000, 1, 2, 2, 3],
        [35001, 2, 2, 2, 3],
        [37000, 2, 3, 2, 3],
        [40000, 2, 3, 2, 4],
      ];
      expect(a.states).toEqual(
        timeline.map(([ms, overtimeCount, x, y, tries], i) => ({
          ...start,
          version: i + 2,
          serverNow: start.startsAt + ms,
          phase: overtimeCount ? 'OVERTIME' : 'ACTIVE',
          periodEndsAt: start.periodEndsAt + 5000 * overtimeCount,
          overtimeCount,
          players: players(x, y, x, tries),
        })),
      );
    });

    it('rolls back a failed participant insert and retries without another finish', async () => {
      const ownerCookie = await account();
      const guestCookie = await createGuest();
      const { host, guest, a, b, start, finish, players, saved, save } =
        await play(30, ownerCookie, guestCookie);
      const insert = prisma.matchParticipant.create.bind(
        prisma.matchParticipant,
      );
      const writes = jest
        .spyOn(prisma.matchParticipant, 'create')
        .mockImplementationOnce(() =>
          insert({
            data: {
              gameId: start.gameId,
              role: 'HOST',
              userId: randomUUID(),
              score: 0,
              attempts: 0,
            },
          }),
        );
      await finish(30, 'INACTIVITY', players(0, 0));
      const first = await saved();
      expect(writes).toHaveBeenCalledTimes(4);
      expect(first).toMatchObject({
        reason: 'INACTIVITY',
        winnerRole: null,
        participants: expect.arrayContaining([
          expect.objectContaining({ role: 'HOST', userId: accounts[0] }),
          expect.objectContaining({ role: 'GUEST', userId: null }),
        ]),
      });
      await Promise.all([checkConnection(host), checkConnection(guest)]);
      expect(a.finishes).toHaveLength(1);
      expect(b.finishes).toHaveLength(1);

      const room = app.get(RoomStoreService).get(first!.roomCode)!;
      expect(app.get(RoomsService).games.prepareRematch(room)).toBe(true);
      await changeLobby(host, guest, guest, 'room:ready', { isReady: true });
      await changeLobby(host, guest, host, 'room:ready', { isReady: true });
      await checkConnection(host);
      const rematch = a.starts[1].gameId;
      games.push(rematch);
      expect(rematch).not.toBe(start.gameId);
      jest.advanceTimersByTime(33001);
      await checkConnection(host);
      expect(save).toHaveBeenCalledTimes(2);
      await save.mock.results[1].value;
      expect(await stored(rematch)).toMatchObject({
        roomCode: first?.roomCode,
        reason: 'INACTIVITY',
      });
      expect(await stored(start.gameId)).toEqual(first);
      const results = await history(ownerCookie).expect(200);
      expect(results.body).toMatchObject(
        [rematch, start.gameId].map((gameId) => ({
          gameId,
          reason: 'INACTIVITY',
          outcome: 'DRAW',
          overtimeCount: 0,
          overtimeSeconds: 0,
          totalSeconds: 30,
        })),
      );
      await history(guestCookie).expect(403);
    });

    it('reports exhausted retries and leaves no partial rows', async () => {
      const { start, finish, players, save, a, b } = await play(
        30,
        await account(),
      );
      const errors = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      const insert = prisma.matchParticipant.create.bind(
        prisma.matchParticipant,
      );
      const missing = randomUUID();
      const writes = jest
        .spyOn(prisma.matchParticipant, 'create')
        .mockImplementation(() =>
          insert({
            data: {
              gameId: start.gameId,
              role: 'HOST',
              userId: missing,
              score: 0,
              attempts: 0,
            },
          }),
        );
      await finish(30, 'INACTIVITY', players(0, 0));
      await expect(save.mock.results[0].value).rejects.toMatchObject({
        code: 'P2003',
      });
      expect(writes).toHaveBeenCalledTimes(6);
      expect(errors).toHaveBeenCalledWith(
        expect.stringContaining(start.gameId),
        expect.any(Error),
      );
      expect(await stored(start.gameId)).toBeNull();
      expect(
        await prisma.matchParticipant.count({
          where: { gameId: start.gameId },
        }),
      ).toBe(0);
      expect(a.finishes).toHaveLength(1);
      expect(b.finishes).toHaveLength(1);
    });

    it('limits a burst before assessment while a second duel continues independently', async () => {
      const { host, guest, a, b, at, start, answer, sync } = await play();
      const other = await readyRoom();
      at(3000);
      await checkConnection(other.host);
      const payload = {
        gameId: start.gameId,
        questionId: 'q1',
        attemptId: 'burst',
        answer: 7,
      };
      const burst = await Promise.all(
        Array.from(
          { length: 25 },
          () => host.emitWithAck('game:answer', payload) as Promise<unknown>,
        ),
      );
      expect(burst[0]).toMatchObject({ ok: true, attempts: 1, correct: false });
      expect(burst.slice(1, 20)).toEqual(
        Array(19).fill(
          expect.objectContaining({
            ok: false,
            error: expect.objectContaining({ code: 'DUPLICATE_ATTEMPT' }),
          }),
        ),
      );
      for (const ack of burst.slice(20))
        expect(ack).toMatchObject({
          ok: false,
          error: { code: 'RATE_LIMITED' },
        });
      host.emit('room:ready', { isReady: true });
      expect(await host.emitWithAck('room:leave', {})).toMatchObject({
        error: { code: 'RATE_LIMITED' },
      });
      expect(await answer(guest, 3000, 7)).toMatchObject({
        ok: true,
        attempts: 1,
      });
      const [question] = other.events.questions;
      expect(question.gameId).not.toBe(start.gameId);
      expect(
        await other.host.emitWithAck('game:answer', {
          ...payload,
          gameId: question.gameId,
          questionId: question.questionId,
          answer: 9,
        }),
      ).toMatchObject({ ok: true, score: 1, attempts: 1 });
      expect(await answer(host, 3049, 8)).toMatchObject({
        error: { code: 'RATE_LIMITED' },
      });
      expect(await answer(host, 3050, 8)).toMatchObject({
        ok: true,
        score: 1,
        attempts: 2,
      });
      at(33001);
      await sync();
      await checkConnection(other.host);
      expect(a.states).toHaveLength(4);
      expect(b.states).toEqual(a.states);
      expect(a.finishes).toMatchObject([
        { gameId: start.gameId, reason: 'SCORE' },
      ]);
      expect(other.events.states).toHaveLength(2);
      expect(other.events.finishes).toMatchObject([
        { gameId: question.gameId, reason: 'SCORE' },
      ]);
    });

    it('keeps inactivity across invalid input, retries and a fresh socket after throttling', async () => {
      const cookie = await account();
      const { host, guest, b, room, start, answer, at, players, saved } =
        await play(30, cookie);
      expect(await answer(host, 5000, 7, 'once')).toMatchObject({
        ok: true,
        correct: false,
      });
      at(34000);
      expect(await answer(host, 34000, 7, 'once')).toMatchObject({
        error: { code: 'DUPLICATE_ATTEMPT' },
      });
      for (let i = 0; i < 19; i++)
        expect(await host.emitWithAck('game:answer', {})).toMatchObject({
          error: { code: 'INVALID_PAYLOAD' },
        });
      expect(await answer(host, 34000, 8)).toMatchObject({
        error: { code: 'RATE_LIMITED' },
      });
      const disconnected = waitForRoomState(guest);
      host.disconnect();
      await disconnected;
      const replacement = createSocket(cookie);
      await connect(replacement);
      expect(await resume(replacement, room.id, start.gameId)).toMatchObject({
        ok: true,
        state: {
          phase: 'OVERTIME',
          overtimeCount: 1,
          players: players(0, 0, 1),
        },
      });
      at(35001);
      await checkConnection(guest);
      expect(b.finishes).toMatchObject([
        { reason: 'INACTIVITY', totalSeconds: 35, players: players(0, 0, 1) },
      ]);
      expect(await saved()).not.toBeNull();
    });

    it('loses an unfinished duel on application restart without saving a result', async () => {
      const cookie = await account();
      const { room, start, host, answer, save } = await play(30, cookie);
      expect(await answer(host, 1000, 8)).toMatchObject({ ok: true, score: 1 });
      await app.close();
      jest.advanceTimersByTime(60000);
      expect(save).not.toHaveBeenCalled();
      jest.useRealTimers();
      await startApp();
      const replacement = createSocket(cookie);
      await connect(replacement);
      expect(await resume(replacement, room.id, start.gameId)).toMatchObject({
        ok: false,
        error: { code: 'GAME_NOT_FOUND' },
      });
      expect(await stored(start.gameId)).toBeNull();
      expect(await replacement.emitWithAck('room:create')).toMatchObject({
        ok: true,
      });
    });

    it('draws after a silent regulation period', async () => {
      const { finish, players, saved } = await play();
      await finish(30, 'INACTIVITY', players(0, 0));
      expect(await saved()).toBeNull();
    });

    it.each([1, 2])(
      'draws after exactly 30 seconds of inactivity with %i online',
      async (online) => {
        const { host, guest, answer, a, finish, players } = await play();
        expect(await answer(host, 5000, 0)).toMatchObject({ correct: false });
        if (online === 1) {
          const state = waitForRoomState(host);
          guest.disconnect();
          await state;
        }
        await finish(35, 'INACTIVITY', players(0, 0, 1, 0));
        expect(a.states.at(-1)).toMatchObject({
          phase: 'OVERTIME',
          overtimeCount: 1,
        });
      },
    );

    it.each([false, true])(
      'resolves both offline at the deadline (leader: %s)',
      async (leading) => {
        const ownerCookie = await account();
        const { host, guest, answer, at, start, winner, saved } = await play(
          30,
          undefined,
          ownerCookie,
        );
        expect(await answer(host, 29000, leading ? 8 : 7)).toMatchObject({
          correct: leading,
        });
        const broadcast = jest.spyOn(namespace.adapter, 'broadcast');
        for (const socket of [guest, host]) {
          const peer = namespace.sockets.get(socket.id!)!;
          const disconnected = new Promise<void>((resolve) =>
            peer.once('disconnect', () => resolve()),
          );
          socket.disconnect();
          await disconnected;
        }
        at(30001);
        expect(await saved()).toMatchObject({
          reason: leading ? 'SCORE' : 'BOTH_OFFLINE',
          winnerRole: leading ? 'HOST' : null,
          participants: expect.arrayContaining([
            expect.objectContaining({ role: 'HOST', userId: null }),
            expect.objectContaining({ role: 'GUEST', userId: accounts[0] }),
          ]),
        });
        const results = await history(ownerCookie).expect(200);
        expect(results.body).toMatchObject([
          {
            gameId: start.gameId,
            reason: leading ? 'SCORE' : 'BOTH_OFFLINE',
            outcome: leading ? 'LOSS' : 'DRAW',
          },
        ]);
        const finishes = broadcast.mock.calls
          .map(([packet]) => packet.data as unknown[])
          .filter(([event]) => event === 'game:finish');
        expect(finishes).toEqual([
          [
            'game:finish',
            expect.objectContaining({
              gameId: start.gameId,
              reason: leading ? 'SCORE' : 'BOTH_OFFLINE',
              winnerId: leading ? winner : null,
            }),
          ],
        ]);
      },
    );

    it.each([30, 60])(
      'keeps the question across extensions after %i seconds and scores at T+1',
      async (duration) => {
        const {
          host,
          guest,
          answer,
          a,
          b,
          finish,
          players,
          winner,
          questions,
          start,
        } = await play(duration);
        const final = (duration + 25) * 1000;
        for (let end = duration * 1000; end < final; end += 5000) {
          for (const ms of [end - 1, end, end + 1]) {
            const hit = ms === final - 4999;
            expect(await answer(host, ms, hit ? 8 : 7)).toMatchObject({
              correct: hit,
            });
            expect(a.states.at(-1)).toMatchObject({
              serverNow: start.startsAt + ms,
              periodEndsAt: start.startsAt + end + (ms > end ? 5000 : 0),
            });
          }
        }
        for (const ms of [final - 1, final])
          expect(await answer(guest, ms, 7)).toMatchObject({ correct: false });
        expect(await answer(guest, final + 1, 8)).toMatchObject({
          error: { code: 'GAME_FINISHED' },
        });
        await finish(duration + 25, 'SCORE', players(1, 0, 15, 2), winner);
        expect(a.questions).toEqual(questions(2));
        expect(b.questions).toEqual(questions(1));
        expect(a.states).toHaveLength(23);
      },
    );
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
        await connect(departing);
        const [cancelled] = events.cancellations as { gameId: string }[];
        expect(
          await departing.timeout(3000).emitWithAck('game:resume', {
            roomId: room.id,
            gameId: cancelled.gameId,
          }),
        ).toMatchObject({ ok: false });
        expect(await members(room)).toEqual(new Set([remaining.id]));
      },
    );
  });
});
