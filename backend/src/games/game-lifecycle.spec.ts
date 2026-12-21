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
