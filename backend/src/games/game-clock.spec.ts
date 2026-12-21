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
  return { room, clock, receive, tick, publish, games, start };
}

describe('server match clock', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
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
      130000, 135000, 140000, 145000,
    ]);
    expect(receive(45000, 'a', true)?.overtimeCount).toBe(3);
    tick(45001);
    expect(room.status).toBe(RoomStatus.FINISHED);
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

  it('settles the previous period before a delayed disconnect', () => {
    const { receive, tick, room, clock, publish } = setup();
    receive(30000);
    room.players[0].isConnected = false;
    tick(30000);
    jest.spyOn(clock, 'now').mockReturnValueOnce(3210 + 30001);
    clock.beforeDisconnect(room);
    room.players[1].isConnected = false;
    expect(publish).toHaveBeenCalledTimes(2);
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
    expect(publish).toHaveBeenCalledTimes(3);
    clock.destroy();
    expect(jest.getTimerCount()).toBe(0);
  });
});
