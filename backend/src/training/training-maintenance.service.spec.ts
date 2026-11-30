import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { createTrainingSession } from './create-training-session';
import { TrainingHistoryService } from './training-history.service';
import { TrainingMaintenanceService } from './training-maintenance.service';
import { TrainingSessionStore } from './training-session.store';

describe('Training history maintenance', () => {
  let moduleRef: TestingModule;
  let store: TrainingSessionStore;
  let history: TrainingHistoryService;
  let service: TrainingMaintenanceService;
  const createMany = jest.fn<(input: unknown) => Promise<{ count: number }>>();
  const logError = jest.fn<Logger['error']>();

  beforeEach(async () => {
    createMany.mockReset().mockResolvedValue({ count: 1 });
    logError.mockReset();
    moduleRef = await Test.createTestingModule({
      providers: [
        TrainingSessionStore,
        TrainingHistoryService,
        TrainingMaintenanceService,
        {
          provide: PrismaService,
          useValue: { trainingResult: { createMany } },
        },
      ],
    }).compile();

    store = moduleRef.get(TrainingSessionStore);
    history = moduleRef.get(TrainingHistoryService);
    service = moduleRef.get(TrainingMaintenanceService);
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-11-30T12:00:00Z'));
    jest.spyOn(Logger.prototype, 'error').mockImplementation(logError);
  });

  afterEach(async () => {
    try {
      await moduleRef.close();
    } finally {
      jest.restoreAllMocks();
      jest.useRealTimers();
    }
  });

  function createSession(playerType: 'user' | 'guest' = 'user') {
    return createTrainingSession(randomUUID(), playerType, {
      operations: ['addition'],
      difficulty: 'easy',
      durationSeconds: 30,
    });
  }

  function addFinishedSession(
    finishedAgoMs = 0,
    playerType: 'user' | 'guest' = 'user',
  ) {
    const session = createSession(playerType);
    session.endsAt = Date.now() - finishedAgoMs;
    session.startedAt = session.endsAt - 30_000;
    store.save(session);
    return session;
  }

  function holdNextWrite() {
    let finish: () => void = () => undefined;
    const promise = new Promise<{ count: number }>((resolve) => {
      finish = () => resolve({ count: 1 });
    });
    createMany.mockReturnValueOnce(promise);
    return finish;
  }

  it('does not process an active session', async () => {
    const session = createSession();
    store.save(session);

    await service.processFinishedSessions();

    expect(createMany).not.toHaveBeenCalled();
    expect(store.findById(session.id)).toBe(session);
  });

  it('also protects history writes from active users and guests directly', async () => {
    const activeUser = createSession('user');
    const finishedGuest = createSession('guest');
    finishedGuest.endsAt = Date.now();

    await history.saveFinishedSession(activeUser);
    await history.saveFinishedSession(finishedGuest);

    expect(createMany).not.toHaveBeenCalled();
  });

  it('saves a finished user with the session ID and scheduled end time', async () => {
    const session = addFinishedSession(60_000);
    session.score = 8;
    session.attempts = 11;

    await service.processFinishedSessions();

    expect(createMany).toHaveBeenCalledTimes(1);
    expect(createMany).toHaveBeenCalledWith({
      data: [
        {
          id: session.id,
          userId: session.playerId,
          difficulty: 'easy',
          operations: ['addition'],
          durationSeconds: 30,
          score: 8,
          attempts: 11,
          startedAt: new Date(session.startedAt),
          finishedAt: new Date(session.endsAt),
        },
      ],
      skipDuplicates: true,
    });
    expect(store.findById(session.id)).toBe(session);
  });

  it('keeps a saved session until retention ends, then removes it', async () => {
    const session = addFinishedSession();
    const deadline = session.endsAt + 10 * 60 * 1000;

    jest.setSystemTime(deadline - 1);
    await service.processFinishedSessions();
    expect(store.findById(session.id)).toBe(session);

    jest.setSystemTime(deadline);
    await service.processFinishedSessions();
    expect(store.findById(session.id)).toBeUndefined();
  });

  it('waits for successful persistence before removing a session', async () => {
    const session = addFinishedSession(10 * 60 * 1000);
    const finishWrite = holdNextWrite();
    const processing = service.processFinishedSessions();

    try {
      expect(createMany).toHaveBeenCalledTimes(1);
      expect(store.findById(session.id)).toBe(session);
    } finally {
      finishWrite();
      await processing;
    }

    expect(store.findById(session.id)).toBeUndefined();
  });

  it('keeps a failed result, continues with other sessions and retries later', async () => {
    const failed = addFinishedSession(10 * 60 * 1000);
    const successful = addFinishedSession(10 * 60 * 1000);
    createMany.mockRejectedValueOnce(new Error('TEST_DATABASE_UNAVAILABLE'));

    await service.processFinishedSessions();

    expect(createMany).toHaveBeenCalledTimes(2);
    expect(store.findById(failed.id)).toBe(failed);
    expect(store.findById(successful.id)).toBeUndefined();
    expect(logError).toHaveBeenCalledTimes(1);

    await service.processFinishedSessions();

    expect(createMany).toHaveBeenCalledTimes(3);
    expect(store.findById(failed.id)).toBeUndefined();
    expect(createMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ id: failed.id })],
        skipDuplicates: true,
      }),
    );
  });

  it('cleans up an old guest without writing it to the database', async () => {
    const oldGuest = addFinishedSession(10 * 60 * 1000, 'guest');
    const recentGuest = addFinishedSession(0, 'guest');

    await service.processFinishedSessions();

    expect(createMany).not.toHaveBeenCalled();
    expect(store.findById(oldGuest.id)).toBeUndefined();
    expect(store.findById(recentGuest.id)).toBe(recentGuest);
  });

  it('starts after one minute, repeats and stops on destruction', async () => {
    addFinishedSession();
    service.onModuleInit();

    await jest.advanceTimersByTimeAsync(59_999);
    expect(createMany).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    expect(createMany).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(60_000);
    expect(createMany).toHaveBeenCalledTimes(2);

    await service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(createMany).toHaveBeenCalledTimes(2);
  });

  it('skips overlapping timer runs and resumes after a slow write', async () => {
    addFinishedSession();
    const finishWrite = holdNextWrite();
    service.onModuleInit();

    try {
      await jest.advanceTimersByTimeAsync(180_000);
      expect(createMany).toHaveBeenCalledTimes(1);
    } finally {
      finishWrite();
      await jest.advanceTimersByTimeAsync(0);
    }

    await jest.advanceTimersByTimeAsync(60_000);
    expect(createMany).toHaveBeenCalledTimes(2);
  });

  it('waits for the current timer run when shutting down', async () => {
    const session = addFinishedSession(10 * 60 * 1000);
    const finishWrite = holdNextWrite();
    service.onModuleInit();
    await jest.advanceTimersByTimeAsync(60_000);

    let closed = false;
    const closing = service.onModuleDestroy().then(() => {
      closed = true;
    });

    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(closed).toBe(false);
      expect(store.findById(session.id)).toBe(session);
    } finally {
      finishWrite();
      await closing;
    }

    expect(closed).toBe(true);
    expect(store.findById(session.id)).toBeUndefined();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(createMany).toHaveBeenCalledTimes(1);
  });

  it('recovers on the next tick after an unexpected batch failure', async () => {
    addFinishedSession();
    jest.spyOn(store, 'findFinished').mockImplementationOnce(() => {
      throw new Error('TEST_UNEXPECTED_BATCH_FAILURE');
    });
    service.onModuleInit();

    await jest.advanceTimersByTimeAsync(60_000);
    expect(createMany).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(60_000);
    expect(createMany).toHaveBeenCalledTimes(1);
  });
});
