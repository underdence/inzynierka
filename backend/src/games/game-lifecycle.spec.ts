import type { Room } from '../rooms/room';
import { RoomStatus } from '../rooms/room-status';
import { RoomStoreService } from '../rooms/room-store.service';
import { RoomsService } from '../rooms/rooms.service';

function setup() {
  const rooms = new RoomsService(new RoomStoreService());
  const games = rooms.games;
  const room = rooms.createRoom({ id: 'a', nickname: 'Host' });
  rooms.joinRoom(room.code, { id: 'b', nickname: 'Guest' });
  const connection = (playerId: string) => ({
    roomId: room.id,
    roomCode: room.code,
    playerId,
  });
  function ready(playerId: string) {
    rooms.updateLobby(connection(playerId), 'ready', { isReady: true });
    return games.startCountdown(room);
  }
  function countdown() {
    ready('a');
    const started = ready('b');
    if (!started) throw new Error('Countdown expected');
    return started;
  }
  function play() {
    const { gameId } = countdown();
    expect(games.countdownElapsed(room, gameId)).toMatchObject({
      phase: 'ACTIVE',
    });
    return gameId;
  }
  return { rooms, games, room, ready, countdown, play, connection };
}

function attempt(
  playerId = 'a',
  elapsedMs = 1000,
  correct = true,
  attemptId = 'first',
) {
  return { playerId, elapsedMs, correct, attemptId };
}

describe('Game lifecycle', () => {
  it.each([
    ['easy', 0, 'addition', 0, 20],
    ['easy', 0.25, 'subtraction', 20, 0],
    ['medium', 0.25, 'subtraction', 0, 100],
    ['hard', 0.25, 'subtraction', 0, 1000],
    ['hard', 0.5, 'multiplication', 2, 50],
    ['hard', 0.75, 'division', 100, 2],
  ] as const)(
    'uses %s ranges for draw %s (%s)',
    (difficulty, draw, operation, left, right) => {
      const { games, room, rooms, connection, play } = setup();
      rooms.updateLobby(connection('a'), 'settings', {
        difficulty,
        durationSeconds: 30,
      });
      const gameId = play();
      const random = jest
        .spyOn(Math, 'random')
        .mockReturnValueOnce(draw)
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(0.99999);
      try {
        expect(games.currentQuestion(room, gameId, 'a')).toEqual({
          gameId,
          questionId: expect.any(String),
          index: 1,
          operation,
          left,
          right,
        });
      } finally {
        random.mockRestore();
      }
    },
  );

  it('retains the entire gap beyond the easy pool and lets either player lead', () => {
    const { games, room, play } = setup();
    const id = play();
    const current = (player: string) => games.currentQuestion(room, id, player);
    const sequence = [current('a')];
    for (let i = 1; i <= 1000; i++) {
      games.recordAttempt(room, id, attempt('a', i, true, String(i)));
      sequence.push(current('a'));
    }
    expect(new Set(sequence.map((q) => q?.questionId)).size).toBe(1001);
    expect(sequence.map((q) => q?.index)).toEqual(
      sequence.map((_, i) => i + 1),
    );
    expect(current('b')).toEqual(sequence[0]);
    const caughtUp = sequence.map((_, i) => {
      const question = current('b');
      games.recordAttempt(room, id, attempt('b', 1000 + i, true, String(i)));
      return question;
    });
    expect(caughtUp).toEqual(sequence);
    expect(current('b')?.index).toBe(1002);
    games.recordAttempt(room, id, attempt('a', 2001, true, 'catch-up'));
    expect(current('a')).toEqual(current('b'));
  });

  it('preserves questions through misses and overtimes and closes access on finish', () => {
    const { games, room, countdown } = setup();
    const { gameId } = countdown();
    const current = (player: string) =>
      games.currentQuestion(room, gameId, player);
    expect(current('a')).toBeUndefined();
    games.countdownElapsed(room, gameId);
    expect(current('outsider')).toBeUndefined();
    expect(games.currentQuestion(room, 'other', 'a')).toBeUndefined();
    const send = jest.fn();
    games.startQuestions(room, gameId, send);
    games.startQuestions(room, gameId, send);
    const first = current('a');
    expect(send.mock.calls).toEqual([
      ['a', first],
      ['b', first],
    ]);
    for (let period = 0; period < 4; period++) {
      const end = 30000 + period * 5000;
      games.recordAttempt(
        room,
        gameId,
        attempt('b', end, false, String(period)),
      );
      expect(games.periodElapsed(room, gameId, period)?.phase).toBe('OVERTIME');
      expect(current('a')).toEqual(first);
      expect(current('b')).toEqual(first);
    }
    expect(send).toHaveBeenCalledTimes(2);
    const hit = attempt('b', 46000);
    games.recordAttempt(room, gameId, hit);
    games.recordAttempt(room, gameId, hit);
    expect(send).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenLastCalledWith('b', current('b'));
    expect(current('b')?.index).toBe(2);
    expect(current('a')).toEqual(first);
    games.periodElapsed(room, gameId, 4);
    expect(current('b')).toBeUndefined();
  });

  it('locks the same settings through play and consecutive overtimes', () => {
    const { room, rooms, games, connection, play } = setup();
    const settings = { difficulty: 'hard', durationSeconds: 90 };
    rooms.updateLobby(connection('a'), 'settings', settings);
    const id = play();
    for (let period = 0; period <= 2; period++) {
      expect(
        rooms.updateLobby(connection('a'), 'settings', {
          difficulty: 'easy',
          durationSeconds: 30,
        }),
      ).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
      expect(room.settings).toEqual(settings);
      games.recordAttempt(
        room,
        id,
        attempt('b', 90000 + period * 5000, false, String(period)),
      );
      expect(games.periodElapsed(room, id, period)).toMatchObject({
        phase: 'OVERTIME',
        overtimeCount: period + 1,
        settings,
      });
    }
  });

  it.each([true, false])(
    'inherits settings unless the host changes them before rematch (change=%s)',
    (change) => {
      const { room, rooms, games, connection, play, countdown } = setup();
      const original = { difficulty: 'medium', durationSeconds: 60 };
      const updated = { difficulty: 'hard', durationSeconds: 90 };
      rooms.updateLobby(connection('a'), 'settings', original);
      const id = play();
      const result = games.periodElapsed(room, id, 0);
      expect(games.prepareRematch(room)).toBe(true);
      expect(room.settings).toEqual(original);
      if (change) rooms.updateLobby(connection('a'), 'settings', updated);
      expect(countdown().settings).toEqual(change ? updated : original);
      expect(result?.settings).toEqual(original);
    },
  );

  it('creates only one countdown for concurrent declarations and locks lobby changes', async () => {
    const { room, rooms, games, ready, connection } = setup();
    expect(games.startCountdown(room)).toBeUndefined();
    const starts = await Promise.all(
      ['b', 'a', 'a', 'b'].map((id) => Promise.resolve().then(() => ready(id))),
    );
    expect(starts.filter(Boolean)).toHaveLength(1);
    expect(room.status).toBe(RoomStatus.READY);
    expect(
      rooms.updateLobby(connection('a'), 'settings', {
        difficulty: 'hard',
        durationSeconds: 60,
      }),
    ).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
    expect(
      rooms.updateLobby(connection('b'), 'ready', { isReady: false }),
    ).toMatchObject({ ok: false });
  });

  it('accepts a single start and rejects attempts outside play', () => {
    const { room, games, countdown } = setup();
    const { gameId, phase } = countdown();
    expect(phase).toBe('COUNTDOWN');
    expect(games.recordAttempt(room, gameId, attempt())).toBeUndefined();
    expect(games.periodElapsed(room, gameId, 0)).toBeUndefined();
    expect(games.countdownElapsed(room, gameId)).toMatchObject({
      phase: 'ACTIVE',
    });
    expect(room.status).toBe(RoomStatus.PLAYING);
    expect(games.countdownElapsed(room, gameId)).toBeUndefined();
    expect(games.startCountdown(room)).toBeUndefined();
    expect(games.periodElapsed(room, gameId, 0)).toMatchObject({
      phase: 'FINISHED',
      winnerId: null,
      reason: 'INACTIVITY',
    });
    expect(room.status).toBe(RoomStatus.FINISHED);
    expect(games.recordAttempt(room, gameId, attempt())).toBeUndefined();
    expect(games.periodElapsed(room, gameId, 0)).toBeUndefined();
  });

  it.each(['a', 'b'])(
    'cancels on disconnect of %s and ignores the obsolete timer',
    (id) => {
      const { room, rooms, games, countdown, ready } = setup();
      const old = countdown();
      rooms.disconnectPlayer(room.code, id, room.id);
      expect(room.status).toBe(RoomStatus.WAITING);
      expect(room.players.every((p) => !p.isReady)).toBe(true);
      expect(games.isCountingDown(room)).toBe(false);
      expect(games.recordAttempt(room, old.gameId, attempt())).toBeUndefined();
      for (const player of room.players) player.isConnected = true;
      expect(ready('a')).toBeUndefined();
      const next = ready('b');
      expect(next).toBeDefined();
      expect(games.countdownElapsed(room, old.gameId)).toBeUndefined();
      expect(room.status).toBe(RoomStatus.READY);
      expect(games.countdownElapsed(room, next!.gameId)).toMatchObject({
        phase: 'ACTIVE',
      });
    },
  );

  it('rechecks connectivity at the start boundary', () => {
    const { room, games, countdown } = setup();
    const { gameId } = countdown();
    room.players[1].isConnected = false;
    expect(games.countdownElapsed(room, gameId)).toEqual({
      gameId,
      phase: 'CANCELLED',
    });
    expect(room.status).toBe(RoomStatus.WAITING);
    expect(games.countdownElapsed(room, gameId)).toBeUndefined();
  });

  it.each([
    ['a', RoomStatus.CLOSED],
    ['b', RoomStatus.WAITING],
  ] as const)('cancels on departure of %s', (id, status) => {
    const { rooms, room, games, countdown } = setup();
    const { gameId } = countdown();
    rooms.leaveRoom(room.code, id, room.id);
    expect(room.status).toBe(status);
    expect(games.isCountingDown(room)).toBe(false);
    expect(games.countdownElapsed(room, gameId)).toBeUndefined();
  });

  it('isolates games by room UUID even with the same invitation code', () => {
    const { room, games, countdown } = setup();
    const first = countdown();
    const other: Room = { ...structuredClone(room), id: 'other' };
    const second = games.startCountdown(other)!;
    expect(second.gameId).not.toBe(first.gameId);
    expect(games.countdownElapsed(other, first.gameId)).toBeUndefined();
    games.countdownElapsed(room, first.gameId);
    games.countdownElapsed(other, second.gameId);
    expect(games.recordAttempt(other, first.gameId, attempt())).toBeUndefined();
    expect(games.periodElapsed(room, second.gameId, 0)).toBeUndefined();
    games.periodElapsed(room, first.gameId, 0);
    expect(other.status).toBe(RoomStatus.PLAYING);
  });

  it('preserves progress through repeated overtime and ignores repeated events', () => {
    const { games, room, play } = setup();
    const id = play();
    expect(games.recordAttempt(room, id, attempt('a', 30001))).toBeUndefined();
    games.recordAttempt(room, id, attempt('a', 30000));
    const tied = games.recordAttempt(room, id, attempt('b', 30000));
    for (let i = 0; i < 3; i++) {
      const extra = games.periodElapsed(room, id, i);
      expect(extra).toMatchObject({
        phase: 'OVERTIME',
        gameId: id,
        sequenceId: tied!.sequenceId,
        players: tied!.players,
        overtimeCount: i + 1,
      });
      expect(room.status).toBe(RoomStatus.PLAYING);
      expect(games.periodElapsed(room, id, i)).toBeUndefined();
    }
    expect(
      games.recordAttempt(room, id, attempt('a', 40000, true, 'second')),
    ).toBeUndefined();
    expect(games.recordAttempt(room, id, attempt('a', 40001))).toBeUndefined();
    games.recordAttempt(room, id, attempt('b', 45000, true, 'second'));
    expect(games.periodElapsed(room, id, 3)).toMatchObject({
      phase: 'FINISHED',
      winnerId: 'b',
      totalSeconds: 45,
      overtimeSeconds: 15,
    });
  });

  it('counts incorrect assessments but carries inactivity across periods', () => {
    const { games, room, play } = setup();
    const id = play();
    games.recordAttempt(room, id, attempt('b', 5000, false));
    expect(
      games.recordAttempt(room, id, attempt('b', 29000, false)),
    ).toBeUndefined();
    expect(games.periodElapsed(room, id, 0)).toMatchObject({
      phase: 'OVERTIME',
    });
    expect(games.periodElapsed(room, id, 1)).toMatchObject({
      reason: 'INACTIVITY',
      winnerId: null,
      players: [{ attempts: 0 }, { attempts: 1, score: 0, questionIndex: 1 }],
    });
  });

  it.each([true, false])(
    'prioritizes score before offline draw (correct=%s)',
    (correct) => {
      const { games, rooms, room, play } = setup();
      const id = play();
      games.recordAttempt(room, id, attempt('a', 28000, correct));
      for (const player of room.players)
        rooms.disconnectPlayer(room.code, player.id);
      expect(room.status).toBe(RoomStatus.PLAYING);
      expect(games.periodElapsed(room, id, 0)).toMatchObject({
        winnerId: correct ? 'a' : null,
        reason: correct ? 'SCORE' : 'BOTH_OFFLINE',
      });
      expect(games.prepareRematch(room)).toBe(false);
    },
  );

  it('requires two fresh declarations and preserves the previous result on rematch', () => {
    const { room, games, play, ready } = setup();
    const previous = structuredClone(room);
    const id = play();
    games.recordAttempt(room, id, attempt());
    const result = games.periodElapsed(room, id, 0)!;
    const saved = structuredClone(result);
    expect(games.startCountdown(room)).toBeUndefined();
    expect(games.prepareRematch(room)).toBe(true);
    expect(room).toEqual({ ...previous, lastActivityAt: room.lastActivityAt });
    expect(ready('b')).toBeUndefined();
    expect(games.prepareRematch(room)).toBe(false);
    const next = ready('a')!;
    expect(next.gameId).not.toBe(id);
    expect(next.sequenceId).not.toBe(result.sequenceId);
    expect(next.overtimeCount).toBe(0);
    for (const player of next.players)
      expect(player).toMatchObject({ score: 0, attempts: 0, questionIndex: 1 });
    games.countdownElapsed(room, next.gameId);
    expect(games.recordAttempt(room, id, attempt())).toBeUndefined();
    expect(games.recordAttempt(room, next.gameId, attempt())).toBeDefined();
    expect(result).toEqual(saved);
  });
});
