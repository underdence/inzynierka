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

    await app.listen(0, '127.0.0.1');

    url = await app.getUrl();
    prisma = app.get(PrismaService);
  });

  afterEach(() => {
    for (const socket of sockets) {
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

  async function createHostRoom() {
    const cookie = await createGuest();
    const socket = createSocket(cookie);

    await connect(socket);

    const result = (await socket.timeout(3000).emitWithAck('room:create')) as {
      ok: boolean;
      room: {
        id: string;
        code: string;
      };
    };

    expect(result.ok).toBe(true);

    return result.room;
  }

  describe('room:join', () => {
    it('joins a second player to a room', async () => {
      const room = await createHostRoom();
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

    it('rejects an invalid room code', async () => {
      const socket = createSocket(await createGuest());

      await connect(socket);

      const result: unknown = await socket
        .timeout(3000)
        .emitWithAck('room:join', { code: 'ABC' });

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'INVALID_ROOM_CODE' },
      });
    });

    it('rejects repeated joining by the same player', async () => {
      const room = await createHostRoom();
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
      const room = await createHostRoom();

      const first = createSocket(await createGuest());
      const second = createSocket(await createGuest());

      await Promise.all([connect(first), connect(second)]);

      const results: unknown[] = await Promise.all([
        first.timeout(3000).emitWithAck('room:join', { code: room.code }),
        second.timeout(3000).emitWithAck('room:join', { code: room.code }),
      ]);

      expect(results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            ok: true,
            room: expect.objectContaining({
              id: room.id,
              players: [
                expect.objectContaining({ role: 'HOST' }),
                expect.objectContaining({ role: 'GUEST' }),
              ],
            }),
          }),
          expect.objectContaining({
            ok: false,
            error: expect.objectContaining({
              code: 'ROOM_FULL',
            }),
          }),
        ]),
      );
    });

    it('rejects joining after logout', async () => {
      const room = await createHostRoom();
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
});
