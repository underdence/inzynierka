import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/configure-app';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { TrainingResult } from '../src/generated/prisma/client.js';
import { TrainingSessionStore } from '../src/training/training-session.store';
import { TrainingMaintenanceService } from '../src/training/training-maintenance.service';
import type { StartTrainingResponse } from '../src/training/training.types';

describe('Training history (e2e)', () => {
  const origin = 'http://localhost:5173';
  const userIds = new Set<string>();
  const guestIds = new Set<string>();
  const trainingIds = new Set<string>();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let store: TrainingSessionStore;
  let maintenance: TrainingMaintenanceService;
  let owner: { id: string; cookie: string };
  let other: { id: string; cookie: string };
  let guestCookie: string;

  async function createUser() {
    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    userIds.add(id);
    const nickname = `Hist_${id.replaceAll('-', '').slice(0, 12)}`;
    await prisma.user.create({
      data: {
        id,
        email: `${id}@example.com`,
        nickname,
        nicknameKey: nickname.toLowerCase(),
        // Konto testowe korzysta z sesji utworzonej poniżej, bez logowania hasłem.
        passwordHash: 'TEST_ACCOUNT_NO_PASSWORD_LOGIN',
      },
    });
    await prisma.session.create({
      data: {
        userId: id,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    return { id, cookie: `math_duel_session=${token}` };
  }

  function resultData(
    userId: string,
    finishedAt: Date,
    id: string = randomUUID(),
  ): TrainingResult {
    return {
      id,
      userId,
      difficulty: 'easy',
      operations: ['addition'],
      durationSeconds: 30,
      score: 3,
      attempts: 5,
      startedAt: new Date(finishedAt.getTime() - 30_000),
      finishedAt,
    };
  }

  function jsonResult(row: TrainingResult) {
    return {
      ...row,
      startedAt: row.startedAt.toISOString(),
      finishedAt: row.finishedAt.toISOString(),
    };
  }

  function history(cookie: string) {
    return request(app.getHttpServer())
      .get('/training/history')
      .set('Cookie', cookie);
  }

  async function start(cookie: string): Promise<StartTrainingResponse> {
    const response = await request(app.getHttpServer())
      .post('/training')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({
        operations: ['addition'],
        difficulty: 'easy',
        durationSeconds: 30,
      })
      .expect(201);
    const body = response.body as StartTrainingResponse;
    expect(body.sessionId).toEqual(expect.any(String));
    trainingIds.add(body.sessionId);
    return body;
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    configureApp(app, origin);
    await app.init();
    prisma = app.get(PrismaService);
    store = app.get(TrainingSessionStore);
    maintenance = app.get(TrainingMaintenanceService);
    // W tej aplikacji testowej wywołujemy zapis ręcznie, bez czekania minutę.
    await maintenance.onModuleDestroy();
    owner = await createUser();
    other = await createUser();
    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    guestIds.add(id);
    await prisma.guestSession.create({
      data: {
        id,
        nickname: `Gosc-${id.replaceAll('-', '').slice(0, 12)}`,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    guestCookie = `math_duel_guest=${token}`;
  }, 30_000);

  afterEach(async () => {
    if (store) for (const id of trainingIds) store.remove(id);
    trainingIds.clear();
    if (prisma)
      await prisma.trainingResult.deleteMany({
        where: { userId: { in: [...userIds] } },
      });
  });

  afterAll(async () => {
    try {
      if (prisma) {
        await prisma.guestSession.deleteMany({
          where: { id: { in: [...guestIds] } },
        });
        await prisma.user.deleteMany({ where: { id: { in: [...userIds] } } });
      }
    } finally {
      if (app) await app.close();
    }
  });

  it('requires a valid session', async () => {
    await request(app.getHttpServer()).get('/training/history').expect(401);
    await history('math_duel_session=invalid').expect(401);
  });

  it('rejects a guest', async () => {
    await history(guestCookie).expect(403);
  });

  it('returns an empty array and disables caching for a new user', async () => {
    await history(owner.cookie)
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect([]);
  });

  it('returns only results belonging to the authenticated user', async () => {
    const a = resultData(owner.id, new Date('2026-01-01T12:00:00Z'));
    const b = resultData(other.id, new Date('2026-01-02T12:00:00Z'));
    await prisma.trainingResult.createMany({ data: [a, b] });
    await history(owner.cookie)
      .expect(200)
      .expect([jsonResult(a)]);
    await history(other.cookie)
      .expect(200)
      .expect([jsonResult(b)]);
    await request(app.getHttpServer())
      .get('/training/history')
      .query({ userId: other.id })
      .set('Cookie', owner.cookie)
      .expect(200)
      .expect([jsonResult(a)]);
  });

  it('returns the newest 20 results without deleting older records', async () => {
    const rows = Array.from({ length: 25 }, (_, index) =>
      resultData(owner.id, new Date(Date.UTC(2026, 0, 1) + index * 60_000)),
    );
    await prisma.trainingResult.createMany({ data: rows });
    await history(owner.cookie)
      .expect(200)
      .expect(rows.slice().reverse().slice(0, 20).map(jsonResult));
    expect(
      await prisma.trainingResult.count({ where: { userId: owner.id } }),
    ).toBe(25);
  });

  it('uses descending IDs to order results with the same finish time', async () => {
    const time = new Date('2026-01-01T12:00:00Z');
    const ids = [randomUUID(), randomUUID()].sort();
    const rows = ids.map((id) => resultData(owner.id, time, id));
    await prisma.trainingResult.createMany({ data: rows });
    await history(owner.cookie)
      .expect(200)
      .expect(rows.slice().reverse().map(jsonResult));
  });

  it('saves a completed training once and keeps its history after memory cleanup', async () => {
    const training = await start(owner.cookie);
    const baseUrl = `/training/${training.sessionId}`;
    await request(app.getHttpServer())
      .get(`${baseUrl}/question`)
      .set('Cookie', owner.cookie)
      .expect(200)
      .expect(training.question);
    await request(app.getHttpServer())
      .post(`${baseUrl}/answers`)
      .set('Origin', origin)
      .set('Cookie', owner.cookie)
      .send({
        questionId: training.question.id,
        answer: training.question.left + training.question.right,
      })
      .expect(200);
    await maintenance.processFinishedSessions();
    await history(owner.cookie).expect(200).expect([]);
    const session = store.findById(training.sessionId);
    if (!session) throw new Error('Missing training session.');
    session.endsAt = Date.now() - 1_000;
    session.startedAt = session.endsAt - 30_000;
    const summary = () =>
      request(app.getHttpServer())
        .get(`${baseUrl}/summary`)
        .set('Cookie', owner.cookie)
        .expect(200);
    const first = await summary();
    expect(first.body).toMatchObject({
      sessionId: training.sessionId,
      finished: true,
      score: 1,
      attempts: 1,
      wrongAnswers: 0,
      accuracyPercent: 100,
    });
    expect((await summary()).body).toEqual(first.body);
    expect(
      await prisma.trainingResult.count({ where: { id: session.id } }),
    ).toBe(1);
    await maintenance.processFinishedSessions();
    await maintenance.processFinishedSessions();
    expect(
      await prisma.trainingResult.count({ where: { id: session.id } }),
    ).toBe(1);
    const expected = jsonResult({
      ...resultData(owner.id, new Date(session.endsAt), session.id),
      score: 1,
      attempts: 1,
    });
    await history(owner.cookie).expect(200).expect([expected]);
    store.remove(session.id);
    expect(store.findById(session.id)).toBeUndefined();
    await history(owner.cookie).expect(200).expect([expected]);
  });

  it('does not save guest training results', async () => {
    const training = await start(guestCookie);
    const session = store.findById(training.sessionId);
    if (!session) throw new Error('Missing training session.');
    session.endsAt = Date.now() - 1_000;
    session.startedAt = session.endsAt - 30_000;
    await maintenance.processFinishedSessions();
    expect(
      await prisma.trainingResult.findUnique({ where: { id: session.id } }),
    ).toBeNull();
  });
});
