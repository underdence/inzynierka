import { type GameAnswer, rejectAnswer } from './game-answer';
import { randomUUID } from 'node:crypto';
import type { Room } from '../rooms/room';
import { isRoomReady } from '../rooms/room-readiness';
import { canRematch } from '../rooms/room-rematch';
import { RoomStatus } from '../rooms/room-status';
import {
  INACTIVITY_MS,
  OVERTIME_SECONDS,
  QUESTION_RULES,
  type GameSettings,
} from './game-rules';
import type { MathTask } from '../math/math.types';
import { randomInt } from '../math/random-int';

const operations = [
  'addition',
  'subtraction',
  'multiplication',
  'division',
] as const;

export interface GameQuestion extends Pick<
  MathTask,
  'operation' | 'left' | 'right'
> {
  gameId: string;
  questionId: string;
  index: number;
}

type SendQuestion = (playerId: string, question: GameQuestion) => void;

export interface Game {
  gameId: string;
  phase: 'COUNTDOWN' | 'ACTIVE' | 'OVERTIME';
  readonly settings: Readonly<GameSettings>;
  sequenceId: string;
  overtimeCount: number;
  players: {
    id: string;
    score: number;
    attempts: number;
    questionIndex: number;
  }[];
}

export interface FinishedGame extends Omit<Game, 'phase'> {
  phase: 'FINISHED';
  winnerId: string | null;
  reason: 'SCORE' | 'BOTH_OFFLINE' | 'INACTIVITY';
  overtimeSeconds: number;
  totalSeconds: number;
}

interface RunningGame {
  state: Game;
  questions: Map<number, MathTask>;
  sendQuestion?: SendQuestion;
  attempts: Map<string, Set<string>>;
  lastAttemptMs: number;
}

export interface AssessedAttempt {
  playerId: string;
  attemptId: string;
  correct: boolean;
  // Server elapsed time since ACTIVE, excluding the countdown.
  elapsedMs: number;
}

function periodSeconds(game: Game): number {
  return game.settings.durationSeconds + game.overtimeCount * OVERTIME_SECONDS;
}

function resetReadiness(room: Room) {
  for (const player of room.players) player.isReady = false;
  room.status = RoomStatus.WAITING;
}

// One registry per room store. Only successful transitions return a snapshot.
export class GameLifecycle {
  private readonly games = new Map<string, RunningGame>();

  startCountdown(room: Room) {
    if (
      this.games.has(room.id) ||
      room.status !== RoomStatus.READY ||
      !isRoomReady(room)
    )
      return;

    const state: Game = {
      gameId: randomUUID(),
      phase: 'COUNTDOWN',
      settings: Object.freeze({ ...room.settings }),
      sequenceId: randomUUID(),
      overtimeCount: 0,
      players: room.players.map(({ id }) => ({
        id,
        score: 0,
        attempts: 0,
        questionIndex: QUESTION_RULES.firstIndex,
      })),
    };
    this.games.set(room.id, {
      state,
      questions: new Map(),
      attempts: new Map(state.players.map(({ id }) => [id, new Set<string>()])),
      lastAttemptMs: 0,
    });
    return structuredClone(state);
  }

  isCountingDown(room: Room): boolean {
    return this.games.get(room.id)?.state.phase === 'COUNTDOWN';
  }

  // Reconcile after a departure/disconnect and again when the timer fires.
  reconcileCountdown(room: Room) {
    const game = this.games.get(room.id)?.state;
    if (game?.phase !== 'COUNTDOWN') return;
    if (
      room.status === RoomStatus.READY &&
      isRoomReady(room) &&
      game.players.every(({ id }) =>
        room.players.some((player) => player.id === id),
      ) &&
      game.settings.difficulty === room.settings.difficulty &&
      game.settings.durationSeconds === room.settings.durationSeconds
    )
      return;

    return this.cancelCountdown(room, game.gameId);
  }

  cancelCountdown(room: Room, gameId: string) {
    const game = this.games.get(room.id)?.state;
    if (game?.phase !== 'COUNTDOWN' || game.gameId !== gameId) return;
    this.games.delete(room.id);
    if (room.status !== RoomStatus.CLOSED) resetReadiness(room);
    return { gameId: game.gameId, phase: 'CANCELLED' as const };
  }

  countdownElapsed(room: Room, gameId: string) {
    const game = this.games.get(room.id)?.state;
    if (!game || game.gameId !== gameId || game.phase !== 'COUNTDOWN') return;
    const cancelled = this.reconcileCountdown(room);
    if (cancelled) return cancelled;
    game.phase = 'ACTIVE';
    room.status = RoomStatus.PLAYING;
    return structuredClone(game);
  }

  currentGame(room: Room) {
    const game = this.games.get(room.id)?.state;
    if (game && room.status === RoomStatus.PLAYING)
      return structuredClone(game);
  }

  currentQuestion(
    room: Room,
    gameId: string,
    playerId: string,
  ): GameQuestion | undefined {
    const running = this.games.get(room.id);
    if (
      !running ||
      room.status !== RoomStatus.PLAYING ||
      running.state.gameId !== gameId
    )
      return;
    const player = running.state.players.find((p) => p.id === playerId);
    if (!player || running.state.phase === 'COUNTDOWN') return;
    const index = player.questionIndex;
    let task = running.questions.get(index);
    if (!task) {
      const operation = operations[randomInt(0, operations.length - 1)];
      task = QUESTION_RULES.generate(
        operation,
        running.state.settings.difficulty,
      );
      running.questions.set(index, task);
    }
    const { id: questionId, operation, left, right } = task;
    return { gameId, questionId, index, operation, left, right };
  }

  startQuestions(room: Room, gameId: string, send: SendQuestion) {
    const running = this.games.get(room.id);
    if (
      !running ||
      running.state.gameId !== gameId ||
      running.state.phase !== 'ACTIVE' ||
      running.sendQuestion
    )
      return;
    running.sendQuestion = send;
    for (const { id } of running.state.players) {
      const question = this.currentQuestion(room, gameId, id);
      if (question) send(id, question);
    }
  }

  answer(
    room: Room,
    playerId: string,
    input: GameAnswer,
    questionAtReceipt: string | undefined,
    elapsedMs: number,
  ) {
    const { gameId, questionId, attemptId, answer } = input;
    const running = this.games.get(room.id);
    if (!running || running.state.gameId !== gameId)
      return rejectAnswer('GAME_NOT_FOUND', 'Nie znaleziono meczu.');
    if (running.attempts.get(playerId)?.has(attemptId))
      return rejectAnswer(
        'DUPLICATE_ATTEMPT',
        'Ta próba została już oceniona.',
      );
    const player = running.state.players.find((p) => p.id === playerId);
    if (!player) return rejectAnswer('NOT_IN_ROOM', 'Brak gracza w meczu.');
    const task = running.questions.get(player.questionIndex);
    if (questionAtReceipt !== questionId || !task || task.id !== questionId)
      return rejectAnswer('STALE_QUESTION', 'To nie jest bieżące pytanie.');
    const correct = answer === task.answer;
    const game = this.recordAttempt(room, gameId, {
      playerId,
      attemptId,
      correct,
      elapsedMs,
    });
    if (!game)
      return rejectAnswer('INVALID_STATE', 'Nie można teraz odpowiedzieć.');
    return {
      ok: true as const,
      game,
      attemptId,
      correct,
      score: player.score,
      attempts: player.attempts,
    };
  }

  // Input is an already validated server assessment, never a client payload.
  recordAttempt(room: Room, gameId: string, attempt: AssessedAttempt) {
    const running = this.games.get(room.id);
    if (!running || room.status !== RoomStatus.PLAYING) return;
    const game = running.state;
    if (game.gameId !== gameId || game.phase === 'COUNTDOWN') return;
    const { playerId, attemptId, correct, elapsedMs } = attempt;
    const seen = running.attempts.get(playerId);
    const player = game.players.find((p) => p.id === playerId);
    if (!player || !seen || seen.has(attemptId)) return;
    const endMs = periodSeconds(game) * 1000;
    if (
      !Number.isFinite(elapsedMs) ||
      elapsedMs < running.lastAttemptMs ||
      elapsedMs > endMs ||
      (game.phase === 'OVERTIME' &&
        elapsedMs <= endMs - OVERTIME_SECONDS * 1000)
    )
      return;

    seen.add(attemptId);
    running.lastAttemptMs = elapsedMs;
    player.attempts++;
    const outcome = correct ? QUESTION_RULES.correct : QUESTION_RULES.incorrect;
    player.score += outcome.points;
    player.questionIndex += outcome.advance;
    if (outcome.advance) {
      // Keep every position until both players have passed it.
      const previous = player.questionIndex - outcome.advance;
      if (game.players.every((p) => p.questionIndex > previous))
        running.questions.delete(previous);
      const question = this.currentQuestion(room, gameId, playerId);
      if (question) running.sendQuestion?.(playerId, question);
    }
    return structuredClone(game);
  }

  // The caller drains on-time assessments before closing this exact period.
  periodElapsed(
    room: Room,
    gameId: string,
    overtimeCount: number,
    bothOffline = room.players.every((player) => !player.isConnected),
  ): Game | FinishedGame | undefined {
    const running = this.games.get(room.id);
    if (!running || room.status !== RoomStatus.PLAYING) return;
    const game = running.state;
    if (
      game.gameId !== gameId ||
      game.phase === 'COUNTDOWN' ||
      game.overtimeCount !== overtimeCount
    )
      return;

    const [a, b] = game.players;
    const totalSeconds = periodSeconds(game);
    const winner = a.score === b.score ? null : a.score > b.score ? a : b;

    if (
      !winner &&
      !bothOffline &&
      totalSeconds * 1000 - running.lastAttemptMs < INACTIVITY_MS
    ) {
      game.phase = 'OVERTIME';
      game.overtimeCount++;
      return structuredClone(game);
    }

    this.games.delete(room.id);
    room.status = RoomStatus.FINISHED;
    return {
      ...game,
      phase: 'FINISHED' as const,
      winnerId: winner?.id ?? null,
      reason: winner ? 'SCORE' : bothOffline ? 'BOTH_OFFLINE' : 'INACTIVITY',
      overtimeSeconds: game.overtimeCount * OVERTIME_SECONDS,
      totalSeconds,
    };
  }

  prepareRematch(room: Room): boolean {
    if (!canRematch(room) || this.games.has(room.id)) return false;
    resetReadiness(room);
    return true;
  }
}
