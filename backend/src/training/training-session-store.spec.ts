import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { createTrainingSession } from './create-training-session';
import { TrainingSessionStore } from './training-session.store';

describe('TrainingSessionStore', () => {
  let store: TrainingSessionStore;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-11-30T12:00:00Z'));
    store = new TrainingSessionStore();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function createSession(playerType: 'user' | 'guest' = 'guest') {
    return createTrainingSession('test-player', playerType, {
      operations: ['addition'],
      difficulty: 'easy',
      durationSeconds: 30,
    });
  }

  it('stores a session and returns undefined for an unknown ID', () => {
    const session = createSession();
    store.save(session);

    expect(store.findById(session.id)).toBe(session);
    expect(store.findById('unknown-session')).toBeUndefined();
  });

  it('finds finished users and guests, including the exact deadline', () => {
    const active = createSession();
    const finishedUser = createSession('user');
    const finishedGuest = createSession('guest');
    finishedUser.endsAt = Date.now() - 1;
    finishedGuest.endsAt = Date.now();

    store.save(active);
    store.save(finishedUser);
    store.save(finishedGuest);

    const finished = store.findFinished();

    expect(finished).toHaveLength(2);
    expect(finished).toEqual(
      expect.arrayContaining([finishedUser, finishedGuest]),
    );
    expect(finished).not.toContain(active);
  });

  it('keeps old sessions until explicitly removed', () => {
    const session = createSession('user');
    store.save(session);
    jest.setSystemTime(session.endsAt + 11 * 60 * 1000);

    expect(store.findFinished()).toEqual([session]);
    expect(store.findById(session.id)).toBe(session);
  });

  it('removes only the selected session and tolerates an unknown ID', () => {
    const first = createSession();
    const second = createSession();
    store.save(first);
    store.save(second);

    store.remove(first.id);
    store.remove('unknown-session');

    expect(store.findById(first.id)).toBeUndefined();
    expect(store.findById(second.id)).toBe(second);
  });
});
