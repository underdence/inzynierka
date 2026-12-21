import type { Room } from '../rooms/room';
import type { GameLifecycle, Game, AssessedAttempt } from './game-lifecycle';
import { OVERTIME_SECONDS } from './game-rules';

interface Match {
  gameId: string;
  start: number;
  startsAt: number;
  deadline: number;
  period: number;
  publish: (state: ReturnType<typeof snapshot>) => void;
  timer?: ReturnType<typeof setTimeout>;
}

// Project monotonic time onto the Unix timeline announced at countdown.
function snapshot(match: Match, game: Game, now: number) {
  return {
    gameId: game.gameId,
    phase: game.phase,
    ...game.settings,
    startsAt: match.startsAt,
    serverNow: match.startsAt + (now - match.start),
    periodEndsAt: match.startsAt + (match.deadline - match.start),
    overtimeCount: game.overtimeCount,
    version: 2 + game.overtimeCount,
    players: game.players.map(({ id, score, attempts }) => ({
      id,
      score,
      attempts,
    })),
  };
}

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
      gameId,
      start,
      startsAt,
      publish,
      period: 0,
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
    if (attempt)
      return this.games.recordAttempt(room, gameId, {
        ...attempt,
        elapsedMs: now - match.start,
      });
  }

  beforeDisconnect(room: Room) {
    this.advance(room, this.now());
  }

  private advance(room: Room, now: number) {
    const match = this.matches.get(room.id);
    if (!match) return;
    // The final millisecond belongs to both players in the closing period.
    while (now > match.deadline) {
      clearTimeout(match.timer);
      match.timer = undefined;
      const next = this.games.periodElapsed(room, match.gameId, match.period);
      if (next?.phase !== 'OVERTIME') {
        this.matches.delete(room.id);
        return;
      }
      match.period++;
      match.deadline += OVERTIME_SECONDS * 1000;
      match.publish(snapshot(match, next, now));
    }
    if (match.timer !== undefined) return;
    const period = match.period;
    match.timer = setTimeout(
      () => {
        if (this.matches.get(room.id) !== match || match.period !== period)
          return;
        match.timer = undefined;
        this.advance(room, this.now());
      },
      Math.max(1, match.deadline + 1 - this.now()),
    );
  }

  destroy() {
    for (const match of this.matches.values()) clearTimeout(match.timer);
    this.matches.clear();
  }
}
