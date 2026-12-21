import { type GameAnswer, rejectAnswer } from './game-answer';
import { RoomStatus } from '../rooms/room-status';
import type { Room } from '../rooms/room';
import type {
  GameLifecycle,
  Game,
  FinishedGame,
  AssessedAttempt,
} from './game-lifecycle';
import { OVERTIME_SECONDS } from './game-rules';

interface Match {
  room: Room;
  gameId: string;
  start: number;
  startsAt: number;
  deadline: number;
  period: number;
  version: number;
  publish: (state: ReturnType<typeof snapshot>) => void;
  pending?: Promise<void>;
  offlineSince?: number;
  timer?: ReturnType<typeof setTimeout>;
}

// Project monotonic time onto the Unix timeline announced at countdown.
function snapshot(match: Match, game: Game | FinishedGame, now: number) {
  const state = {
    gameId: game.gameId,
    ...game.settings,
    startsAt: match.startsAt,
    serverNow: match.startsAt + (now - match.start),
    periodEndsAt: match.startsAt + (match.deadline - match.start),
    overtimeCount: game.overtimeCount,
    version: ++match.version,
    players: game.players.map(({ id, score, attempts }) => ({
      id,
      score,
      attempts,
    })),
  };
  if (game.phase !== 'FINISHED') return { ...state, phase: game.phase };
  const { phase, winnerId, reason, overtimeSeconds, totalSeconds } = game;
  return { ...state, phase, winnerId, reason, overtimeSeconds, totalSeconds };
}

export type FinalScore = Extract<
  ReturnType<typeof snapshot>,
  { phase: 'FINISHED' }
>;

export class GameClock {
  private readonly matches = new Map<string, Match>();

  constructor(
    private readonly games: GameLifecycle,
    readonly now: () => number = () => Math.floor(performance.now()),
  ) {}

  activate(
    room: Room,
    gameId: string,
    start: number,
    startsAt: number,
    publish: Match['publish'],
  ) {
    const now = this.now();
    if (now < start) return;
    const game = this.games.countdownElapsed(room, gameId);
    if (game?.phase !== 'ACTIVE') return;
    const match: Match = {
      room,
      gameId,
      start,
      startsAt,
      publish,
      period: 0,
      version: 1, // COUNTDOWN was already sent.
      deadline: start + game.settings.durationSeconds * 1000,
    };
    this.matches.set(room.id, match);
    publish(snapshot(match, game, now));
    this.advance(room, now);
    return this.matches.has(room.id) ? 'ACTIVE' : 'FINISHED';
  }

  // Capture receipt before synchronous validation. No await between receipt
  // and assessment, so the timer can never overtake an on-time attempt.
  receive(
    room: Room,
    gameId: string,
    assess: () => Omit<AssessedAttempt, 'elapsedMs'> | undefined,
  ) {
    const now = this.now();
    const match = this.matches.get(room.id);
    if (!match || match.gameId !== gameId) return;
    this.advance(room, now);
    if (this.matches.get(room.id) !== match) return;
    const attempt = assess();
    if (!attempt) return;
    const game = this.games.recordAttempt(room, gameId, {
      ...attempt,
      elapsedMs: now - match.start,
    });
    if (game) match.publish(snapshot(match, game, now));
    return game;
  }

  // Start session checks concurrently, but commit in server receipt order.
  answer(
    room: Room,
    playerId: string,
    input: GameAnswer,
    authorize: () => Promise<boolean>,
    isBound: () => boolean,
  ) {
    const received = this.now();
    const match = this.matches.get(room.id);
    const finished = () =>
      rejectAnswer('GAME_FINISHED', 'Mecz został zakończony.');
    if (room.status === RoomStatus.FINISHED) return finished();
    if (!match) return rejectAnswer('INVALID_STATE', 'Mecz nie jest aktywny.');
    if (match.gameId !== input.gameId)
      return rejectAnswer('GAME_NOT_FOUND', 'Nie znaleziono meczu.');
    // A queued hit must not make a peer's future question valid retroactively.
    const questionAtReceipt = this.games.currentQuestion(
      room,
      input.gameId,
      playerId,
    )?.questionId;
    const previous = match.pending;
    const authorized = authorize().catch(() => false);
    const result = Promise.all([previous, authorized]).then(([, valid]) => {
      if (!valid)
        return rejectAnswer('UNAUTHORIZED', 'Brak ważnej sesji gracza.');
      if (!isBound())
        return rejectAnswer(
          'NOT_IN_ROOM',
          'Brak aktywnego połączenia z pokojem.',
        );
      if (this.matches.get(room.id) !== match) return finished();
      this.advance(room, received);
      if (this.matches.get(room.id) !== match) return finished();
      const assessment = this.games.answer(
        room,
        playerId,
        input,
        questionAtReceipt,
        received - match.start,
      );
      if (!assessment.ok) return assessment;
      const { game, ...ack } = assessment;
      match.publish(snapshot(match, game, this.now()));
      return ack;
    });
    const resume = () => {
      if (match.pending !== pending || this.matches.get(room.id) !== match)
        return;
      match.pending = undefined;
      this.advance(room, this.now());
    };
    const pending = result.then(resume, resume);
    match.pending = pending;
    return result;
  }

  activeRoom(roomId: string, gameId: string) {
    const match = this.matches.get(roomId);
    if (match?.gameId === gameId) return match.room;
  }

  async resume(
    room: Room,
    gameId: string,
    playerId: string,
    bind: () => boolean,
  ) {
    const match = this.matches.get(room.id);
    if (!match || match.gameId !== gameId) return;
    // Let on-time answers settle before deciding whether a return is still possible.
    let now = this.now();
    while (
      this.matches.get(room.id) === match &&
      match.pending &&
      now > match.deadline
    ) {
      await match.pending;
      now = this.now();
    }
    if (this.matches.get(room.id) !== match) return;
    this.advance(room, now);
    const player = room.players.find((p) => p.id === playerId);
    const question = this.games.currentQuestion(room, gameId, playerId);
    if (!player || !question || !bind()) return;
    player.isConnected = true;
    room.lastActivityAt = Date.now();
    match.offlineSince = undefined;
    return { state: this.publishConnection(room, now), question };
  }

  publishConnection(room: Room, now = this.now()) {
    const match = this.matches.get(room.id);
    if (!match) return;
    const game = this.games.currentGame(room);
    if (!game) return;
    const state = snapshot(match, game, now);
    match.publish(state);
    return state;
  }

  beforeDisconnect(room: Room) {
    const now = this.now();
    const match = this.matches.get(room.id);
    if (!match) return;
    if (room.players.filter((p) => p.isConnected).length === 1)
      match.offlineSince = now;
    if (!match.pending) this.advance(room, now);
  }

  private advance(room: Room, now: number) {
    const match = this.matches.get(room.id);
    if (!match) return;
    // The final millisecond belongs to both players in the closing period.
    while (now > match.deadline) {
      clearTimeout(match.timer);
      match.timer = undefined;
      const next = this.games.periodElapsed(
        room,
        match.gameId,
        match.period,
        match.offlineSince === undefined
          ? undefined
          : match.offlineSince <= match.deadline,
      );
      if (next?.phase !== 'OVERTIME') {
        this.matches.delete(room.id);
        if (next?.phase === 'FINISHED')
          match.publish(snapshot(match, next, this.now()));
        return;
      }
      match.period++;
      match.deadline += OVERTIME_SECONDS * 1000;
      match.publish(snapshot(match, next, this.now()));
    }
    if (match.pending || match.timer !== undefined) return;
    const period = match.period;
    match.timer = setTimeout(
      () => {
        if (this.matches.get(room.id) !== match || match.period !== period)
          return;
        match.timer = undefined;
        if (!match.pending) this.advance(room, this.now());
      },
      Math.max(1, match.deadline + 1 - this.now()),
    );
  }

  destroy() {
    for (const match of this.matches.values()) clearTimeout(match.timer);
    this.matches.clear();
  }
}
