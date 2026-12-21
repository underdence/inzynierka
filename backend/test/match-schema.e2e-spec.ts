import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { Prisma } from '../src/generated/prisma/client.js';

describe('Match schema (PostgreSQL)', () => {
  const db = new PrismaService(new ConfigService());
  const games: string[] = [];
  const users: string[] = [];

  async function account() {
    const id = randomUUID();
    await db.user.create({
      data: {
        id,
        email: id + '@example.test',
        nickname: id,
        nicknameKey: id,
        passwordHash: 'NO_LOGIN',
      },
    });
    users.push(id);
    return id;
  }

  function result(
    host: string | null,
    guest: string | null,
    overtimeCount = 0,
  ) {
    const gameId = randomUUID();
    games.push(gameId);
    const totalSeconds = 60 + 5 * overtimeCount;
    const finishedAt = new Date();
    return {
      gameId,
      roomCode: 'ABC123',
      difficulty: 'medium',
      durationSeconds: 60,
      overtimeCount,
      overtimeSeconds: 5 * overtimeCount,
      totalSeconds,
      startedAt: new Date(finishedAt.getTime() - totalSeconds * 1000),
      finishedAt,
      reason: 'SCORE',
      winnerRole: 'GUEST',
      participants: {
        create: [
          { role: 'HOST', userId: host, score: 2, attempts: 4 },
          { role: 'GUEST', userId: guest, score: 3, attempts: 3 },
        ],
      },
    } satisfies Prisma.MatchCreateInput;
  }

  afterEach(async () => {
    await db.match.deleteMany({ where: { gameId: { in: games.splice(0) } } });
    await db.user.deleteMany({ where: { id: { in: users.splice(0) } } });
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('keeps a guest win and a drawn rematch in the same room', async () => {
    const host = await account();
    const first = result(host, null);
    const second = result(host, null, 2);
    second.participants.create[0].score = 3;
    await db.match.create({ data: first });
    await db.match.create({
      data: { ...second, reason: 'INACTIVITY', winnerRole: null },
    });
    const history = await db.match.findMany({
      where: { participants: { some: { userId: host } } },
      include: { participants: true },
    });
    expect(history).toHaveLength(2);
    expect(history).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          gameId: first.gameId,
          roomCode: first.roomCode,
          state: 'FINISHED',
          winnerRole: 'GUEST',
          totalSeconds: 60,
          overtimeCount: 0,
          participants: expect.arrayContaining([
            expect.objectContaining({
              role: 'GUEST',
              userId: null,
              score: 3,
              attempts: 3,
            }),
          ]),
        }),
        expect.objectContaining({
          gameId: second.gameId,
          roomCode: first.roomCode,
          winnerRole: null,
          reason: 'INACTIVITY',
          overtimeCount: 2,
          overtimeSeconds: 10,
          totalSeconds: 70,
        }),
      ]),
    );
  });

  it('shares one match and preserves its winner after account deletion', async () => {
    const host = await account();
    const guest = await account();
    const data = result(host, guest);
    await db.match.create({ data });
    for (const userId of [host, guest]) {
      expect(
        await db.matchParticipant.findMany({ where: { userId } }),
      ).toMatchObject([{ gameId: data.gameId }]);
    }
    await db.user.delete({ where: { id: guest } });
    const saved = await db.match.findUniqueOrThrow({
      where: { gameId: data.gameId },
      include: { participants: true },
    });
    expect(saved.winnerRole).toBe('GUEST');
    expect(saved.participants).toHaveLength(2);
    expect(saved.participants).toContainEqual(
      expect.objectContaining({ role: 'GUEST', userId: null, score: 3 }),
    );
  });

  it('rejects duplicate games, seats and accounts', async () => {
    const host = await account();
    const data = result(host, null);
    await db.match.create({ data });
    const duplicate = { code: 'P2002' };
    await expect(db.match.create({ data })).rejects.toMatchObject(duplicate);
    await expect(
      db.matchParticipant.create({
        data: { gameId: data.gameId, role: 'HOST', score: 0, attempts: 0 },
      }),
    ).rejects.toMatchObject(duplicate);
    await expect(
      db.match.create({ data: result(host, host) }),
    ).rejects.toMatchObject(duplicate);
  });

  it('rolls back guest-only, incomplete and inconsistent results', async () => {
    const host = await account();
    const incomplete = result(host, null);
    incomplete.participants.create.pop();
    const wrongWinner = result(host, null);
    wrongWinner.participants.create[0].score = 4;
    for (const data of [
      result(null, null),
      incomplete,
      wrongWinner,
      { ...result(host, null, 2), totalSeconds: 65 },
    ]) {
      await expect(db.match.create({ data })).rejects.toThrow();
      expect(
        await db.match.findUnique({ where: { gameId: data.gameId } }),
      ).toBeNull();
    }
  });
});
