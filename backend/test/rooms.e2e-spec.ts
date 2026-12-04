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

describe('Rooms (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let url: string;

  const origin = 'http://localhost:5173';
  const sockets = new Set<Socket>();
  const guestTokenHashes = new Set<string>();

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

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
        createdAt: expect.any(Number),
        lastActivityAt: expect.any(Number),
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
});
