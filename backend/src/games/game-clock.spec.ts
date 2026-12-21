import { parseAnswer } from './game-answer';
import { generateTask } from '../math/generate-task';
jest.mock('../math/generate-task');
import { RoomsService } from '../rooms/rooms.service';
import { RoomStoreService } from '../rooms/room-store.service';
import { RoomStatus } from '../rooms/room-status';
import { GameClock } from './game-clock';
import { DURATIONS_SECONDS, type GameSettings } from './game-rules';

function setup(durationSeconds: GameSettings['durationSeconds'] = 30) {
  const rooms = new RoomsService(new RoomStoreService());
  const room = rooms.createRoom({ id: 'a', nickname: 'Host' });
  rooms.joinRoom(room.code, { id: 'b', nickname: 'Guest' });
  room.settings = { ...room.settings, durationSeconds };
  const { games } = rooms;
  let time = 0;
  const clock = new GameClock(games, () => 3210 + time);
  const publish = jest.fn();
  function start() {
    for (const player of room.players) player.isReady = true;
    room.status = RoomStatus.READY;
    const { gameId } = games.startCountdown(room)!;
    clock.activate(room, gameId, clock.now(), 100000, publish);
    return gameId;
  }
  const id = start();
  let index = 0;
  function receive(
    ms: number,
    playerId = 'a',
    correct = false,
    attemptId = String(++index),
  ) {
    time = ms;
    return clock.receive(room, id, () => ({
      playerId,
      correct,
      attemptId,
      elapsedMs: 0,
    }));
  }
  function tick(ms: number) {
    time = ms;
    jest.advanceTimersToNextTimer();
  }
  return {
    room,
    clock,
    receive,
    tick,
    publish,
    games,
    start,
    id,
    setTime: (ms: number) => {
      time = ms;
    },
  };
}

describe('server match clock', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.mocked(generateTask).mockReturnValue({
      id: 'q',
      operation: 'addition',
      difficulty: 'easy',
      left: 5,
      right: 3,
      answer: 8,
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it.each(['', '   ', '1.2', '8e0', '0x8', true, null, [], {}, Infinity, 1.2])(
    'rejects invalid input %j',
    (answer) => {
      expect(
        parseAnswer({ gameId: 'g', questionId: 'q', attemptId: 'a', answer }),
      ).toBeUndefined();
    },
  );
  it.each([
    [5, 3, '08'],
    [5, 3, 8],
    [5, -5, 0],
    [3, -5, '-2'],
  ] as const)(
    'compares %i plus %i numerically with %s',
    async (left, right, answer) => {
      const { clock, room, games, id } = setup();
      jest.mocked(generateTask).mockReturnValueOnce({
        id: 'q',
        operation: right < 0 ? 'subtraction' : 'addition',
        difficulty: 'easy',
        left,
        right: Math.abs(right),
        answer: left + right,
      });
      games.startQuestions(room, id, jest.fn());
      const input = parseAnswer({
        gameId: id,
        questionId: 'q',
        attemptId: 'a',
        answer,
      })!;
      expect(
        await clock.answer(
          room,
          'a',
          input,
          async () => true,
          () => true,
        ),
      ).toMatchObject({ ok: true, score: 1, attempts: 1 });
    },
  );

  it('rejects a peer question submitted before the previous hit is confirmed', async () => {
    const { clock, room, games, id } = setup();
    games.startQuestions(room, id, jest.fn());
    jest.mocked(generateTask).mockReturnValueOnce({
      id: 'next',
      operation: 'addition',
      difficulty: 'easy',
      left: 5,
      right: 3,
      answer: 8,
    });
    const submit = (player: string, questionId: string) =>
      clock.answer(
        room,
        player,
        { gameId: id, questionId, attemptId: questionId, answer: 8 },
        async () => true,
        () => true,
      );
    await submit('b', 'q');
    expect(
      await Promise.all([submit('a', 'q'), submit('a', 'next')]),
    ).toMatchObject([
      { ok: true, score: 1 },
      { error: { code: 'STALE_QUESTION' } },
    ]);
    expect(await submit('a', 'next')).toMatchObject({
      ok: true,
      score: 2,
      attempts: 2,
    });
  });
  it.each([30000, 35000])(
    'drains simultaneous answers at %i before expiry despite reversed session checks',
    async (end) => {
      const { room, clock, games, id, setTime, tick, publish, receive } =
        setup();
      if (end > 30000) receive(29999);
      games.startQuestions(room, id, jest.fn());
      setTime(end);
      let release!: (valid: boolean) => void;
      const delayed = new Promise<boolean>((resolve) => {
        release = resolve;
      });
      const input = {
        gameId: id,
        questionId: 'q',
        attemptId: 'same',
        answer: 8,
      };
      const submit = (player: string, auth = Promise.resolve(true)) =>
        clock.answer(
          room,
          player,
          input,
          () => auth,
          () => true,
        );
      const results = Promise.all([
        submit('a', delayed),
        submit('a'),
        submit('b'),
      ]);
      tick(end + 1);
      await Promise.resolve();
      release(true);
      expect(await results).toMatchObject([
        { ok: true, score: 1 },
        { ok: false, error: { code: 'DUPLICATE_ATTEMPT' } },
        { ok: true, score: 1, attempts: 1 },
      ]);
      expect(publish).toHaveBeenLastCalledWith(
        expect.objectContaining({
          phase: 'OVERTIME',
          periodEndsAt: 100000 + end + 5000,
        }),
      );
    },
  );
  it('rejects a lost binding and a late answer without extending inactivity', async () => {
    const { room, clock, games, id, setTime } = setup();
    games.startQuestions(room, id, jest.fn());
    const input = { gameId: id, questionId: 'q', attemptId: 'same', answer: 8 };
    setTime(30000);
    let bound = true;
    const pending = clock.answer(
      room,
      'a',
      input,
      async () => true,
      () => bound,
    );
    bound = false;
    setTime(30001);
    const late = clock.answer(
      room,
      'b',
      input,
      async () => true,
      () => true,
    );
    expect(await pending).toMatchObject({ error: { code: 'NOT_IN_ROOM' } });
    expect(await late).toMatchObject({ error: { code: 'GAME_FINISHED' } });
    expect(room.status).toBe(RoomStatus.FINISHED);
  });

  it('keeps scores and progress through two ties and closes at 3-2', () => {
    const { receive, tick, publish, room, id } = setup();
    receive(2000, 'a', true);
    receive(3000, 'b', false, 'miss');
    expect(receive(4000, 'b', false, 'miss')).toBeUndefined();
    receive(30000, 'b', true);
    tick(30001);
    receive(31000, 'a', true);
    receive(35000, 'b', true);
    tick(35001);
    receive(37000, 'a', true);
    const last = receive(40000, 'b', false);
    expect(last?.players.map((p) => p.questionIndex)).toEqual([4, 3]);
    expect(room.status).toBe(RoomStatus.PLAYING);
    expect(receive(40001, 'b', true)).toBeUndefined();
    expect(room.status).toBe(RoomStatus.FINISHED);
    tick(50000);
    expect(receive(50001, 'b', true)).toBeUndefined();
    expect(publish).toHaveBeenCalledTimes(11);
    expect(publish).toHaveBeenLastCalledWith({
      gameId: id,
      phase: 'FINISHED',
      version: 12,
      ...room.settings,
      startsAt: 100000,
      periodEndsAt: 140000,
      serverNow: 140001,
      overtimeCount: 2,
      overtimeSeconds: 10,
      totalSeconds: 40,
      winnerId: 'a',
      reason: 'SCORE',
      players: [
        { id: 'a', score: 3, attempts: 3 },
        { id: 'b', score: 2, attempts: 4 },
      ],
    });
    expect(publish.mock.calls.slice(0, -1).map(([state]) => state)).toEqual(
      [
        [0, 0, 0, 0, 0],
        [0, 1, 1, 0, 0],
        [0, 1, 1, 0, 1],
        [0, 1, 1, 1, 2],
        [1, 1, 1, 1, 2],
        [1, 2, 2, 1, 2],
        [1, 2, 2, 2, 3],
        [2, 2, 2, 2, 3],
        [2, 3, 3, 2, 3],
        [2, 3, 3, 2, 4],
      ].map(([overtimeCount, a, attemptsA, b, attemptsB], index) =>
        expect.objectContaining({
          gameId: id,
          version: index + 2,
          overtimeCount,
          phase: overtimeCount ? 'OVERTIME' : 'ACTIVE',
          players: [
            { id: 'a', score: a, attempts: attemptsA },
            { id: 'b', score: b, attempts: attemptsB },
          ],
        }),
      ),
    );
  });

  describe.each(DURATIONS_SECONDS)('%i seconds', (duration) => {
    it.each([0, 1, 2])(
      'includes both players at boundary %i and catches up before the next receipt',
      (period) => {
        const { receive, tick, room, publish } = setup(duration);
        const end = duration * 1000 + period * 5000;
        receive(duration * 1000 - 1);
        expect(receive(end - 1)?.overtimeCount).toBe(period);
        tick(end);
        expect(receive(end, 'a', true)?.overtimeCount).toBe(period);
        expect(receive(end, 'b', true)?.overtimeCount).toBe(period);
        expect(receive(end + 1)?.overtimeCount).toBe(period + 1);
        expect(publish).toHaveBeenLastCalledWith(
          expect.objectContaining({
            phase: 'OVERTIME',
            periodEndsAt: 100000 + end + 5000,
            serverNow: 100000 + end + 1,
            players: expect.arrayContaining([
              expect.objectContaining({ id: 'a', score: 1 }),
              expect.objectContaining({ id: 'b', score: 1 }),
            ]),
          }),
        );
        expect(room.status).toBe(RoomStatus.PLAYING);
      },
    );
    it.each([0, 1, 2])(
      'rejects a late equalizer after a lead in period %i',
      (period) => {
        const { receive, room } = setup(duration);
        const end = duration * 1000 + period * 5000;
        receive(duration * 1000 - 1);
        expect(receive(end - 1, 'a', true)?.overtimeCount).toBe(period);
        expect(receive(end, 'b')?.overtimeCount).toBe(period);
        expect(receive(end + 1, 'b', true)).toBeUndefined();
        expect(room.status).toBe(RoomStatus.FINISHED);
        expect(jest.getTimerCount()).toBe(0);
      },
    );
  });

  it('catches up from background without drift despite a wall clock jump', () => {
    const { receive, tick, publish, room } = setup();
    receive(30000);
    jest.setSystemTime(Date.now() + 86400000);
    tick(42345);
    expect(publish.mock.calls.map(([state]) => state.periodEndsAt)).toEqual([
      130000, 130000, 135000, 140000, 145000,
    ]);
    expect(receive(45000, 'a', true)?.overtimeCount).toBe(3);
    tick(45001);
    expect(room.status).toBe(RoomStatus.FINISHED);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([
    { correct: true, offline: 2, winnerId: 'b', reason: 'SCORE' },
    { correct: false, offline: 2, winnerId: null, reason: 'BOTH_OFFLINE' },
    { correct: false, offline: 1, winnerId: null, reason: 'INACTIVITY' },
  ])(
    'finishes with $reason even with $offline offline',
    ({ correct, offline, winnerId, reason }) => {
      const { receive, tick, room, publish } = setup(60);
      receive(1000, 'b', correct);
      room.players[1].isConnected = false;
      room.players[0].isConnected = offline === 1;
      tick(60001);
      expect(publish).toHaveBeenLastCalledWith(
        expect.objectContaining({
          phase: 'FINISHED',
          winnerId,
          reason,
          overtimeCount: 0,
          overtimeSeconds: 0,
          totalSeconds: 60,
        }),
      );
      expect(jest.getTimerCount()).toBe(0);
    },
  );

  it('extends on one miss at the deadline and waits for the full overtime', () => {
    const { receive, tick, publish } = setup();
    receive(30000, 'b');
    tick(30001);
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'OVERTIME' }),
    );
    receive(31000, 'a', true);
    tick(35000);
    expect(publish).toHaveBeenCalledTimes(4);
    tick(35001);
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({
        phase: 'FINISHED',
        winnerId: 'a',
        reason: 'SCORE',
        overtimeCount: 1,
        overtimeSeconds: 5,
        totalSeconds: 35,
      }),
    );
    expect(jest.getTimerCount()).toBe(0);
  });

  it('checks shared inactivity only at a deadline and ignores duplicate attempts', () => {
    const { receive, tick, room } = setup(60);
    tick(31000);
    expect(room.status).toBe(RoomStatus.PLAYING);
    receive(35000, 'b', false, 'miss');
    expect(receive(59999, 'b', false, 'miss')).toBeUndefined();
    tick(60001);
    expect(room.status).toBe(RoomStatus.PLAYING);
    tick(65001);
    expect(room.status).toBe(RoomStatus.FINISHED);
  });

  it.each([0, 1])('checks inactivity after the last miss at %i ms', (ms) => {
    const { receive, tick, room } = setup();
    receive(ms);
    tick(30001);
    expect(room.status).toBe(ms ? RoomStatus.PLAYING : RoomStatus.FINISHED);
  });

  it.each([7, 8])(
    'settles a pending boundary answer of %i before binding a returning player',
    async (answer) => {
      const { clock, room, games, id, setTime, publish } = setup();
      room.players[1].isConnected = false;
      games.currentQuestion(room, id, 'a');
      setTime(30000);
      const result = clock.answer(
        room,
        'a',
        { gameId: id, questionId: 'q', attemptId: 'last', answer },
        () => Promise.resolve(true),
        () => true,
      );
      setTime(30001);
      const bind = jest.fn(() => true);
      const returning = clock.resume(room, id, 'b', bind);
      expect(bind).not.toHaveBeenCalled();
      expect(await result).toMatchObject({ ok: true });
      if (answer === 8) {
        expect(await returning).toBeUndefined();
        expect(bind).not.toHaveBeenCalled();
        expect(publish).toHaveBeenLastCalledWith(
          expect.objectContaining({ phase: 'FINISHED', winnerId: 'a' }),
        );
        expect(jest.getTimerCount()).toBe(0);
      } else {
        expect(await returning).toMatchObject({
          state: { phase: 'OVERTIME', overtimeCount: 1 },
        });
        expect(bind).toHaveBeenCalledTimes(1);
      }
    },
  );

  it('keeps one timer through 100 active ties and rejects the old match after a rematch', async () => {
    const { clock, room, games, receive, tick, publish, start, id } = setup();
    for (let period = 1; period <= 100; period++) {
      const end = 30000 + (period - 1) * 5000;
      expect(receive(end)).toBeDefined();
      tick(end + 1);
      clock.publishConnection(room);
      expect(publish).toHaveBeenCalledTimes(1 + period * 3);
      expect(publish).toHaveBeenLastCalledWith(
        expect.objectContaining({
          phase: 'OVERTIME',
          overtimeCount: period,
          periodEndsAt: 100000 + end + 5000,
        }),
      );
      expect(jest.getTimerCount()).toBe(1);
    }
    receive(530000, 'a', true);
    tick(530001);
    expect(publish).toHaveBeenCalledTimes(303);
    expect(jest.getTimerCount()).toBe(0);
    expect(games.prepareRematch(room)).toBe(true);
    const newId = start();
    const bind = jest.fn(() => true);
    expect(await clock.resume(room, id, 'a', bind)).toBeUndefined();
    expect(bind).not.toHaveBeenCalled();
    const submit = (gameId: string) =>
      clock.answer(
        room,
        'a',
        { gameId, questionId: 'q', attemptId: 'retry', answer: 7 },
        () => Promise.resolve(true),
        () => true,
      );
    expect(await submit(id)).toMatchObject({
      ok: false,
      error: { code: 'GAME_NOT_FOUND' },
    });
    expect(await submit(newId)).toMatchObject({
      ok: true,
      attempts: 1,
      score: 0,
    });
    expect(publish).toHaveBeenCalledTimes(305);
    expect(jest.getTimerCount()).toBe(1);
  });

  it('settles the previous period before a delayed disconnect', () => {
    const { receive, tick, room, clock, publish } = setup();
    receive(30000);
    room.players[0].isConnected = false;
    tick(30000);
    jest.spyOn(clock, 'now').mockReturnValueOnce(3210 + 30001);
    clock.beforeDisconnect(room);
    room.players[1].isConnected = false;
    expect(publish).toHaveBeenCalledTimes(3);
    tick(35001);
    expect(room.status).toBe(RoomStatus.FINISHED);
  });

  it('ignores callbacks from prior periods and games and stops on shutdown', () => {
    const timers = jest.spyOn(global, 'setTimeout');
    const { receive, tick, room, clock, publish, games, start } = setup();
    const stale = timers.mock.calls.at(-1)![0] as () => void;
    receive(30000);
    receive(30001, 'a', true);
    stale();
    expect(jest.getTimerCount()).toBe(1);
    tick(35001);
    expect(games.prepareRematch(room)).toBe(true);
    start();
    stale();
    expect(publish).toHaveBeenCalledTimes(6);
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ version: 2 }),
    );
    clock.destroy();
    expect(jest.getTimerCount()).toBe(0);
  });
});
