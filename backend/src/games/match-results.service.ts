import { Injectable, Logger } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Match, MatchParticipant } from '../generated/prisma/client.js';
import type { FinalScore } from './game-clock';

type Seat = Pick<MatchParticipant, 'role' | 'userId'> & { id: string };
class ResultConflict extends Error {}

@Injectable()
export class MatchResultsService {
  private readonly logger = new Logger(MatchResultsService.name);

  constructor(private readonly db: PrismaService) {}

  async save(roomCode: string, seats: Seat[], result: FinalScore) {
    if (seats.every((s) => s.userId === null)) return;
    const {
      gameId,
      difficulty,
      durationSeconds,
      overtimeCount,
      overtimeSeconds,
      totalSeconds,
      reason,
    } = result;
    const match: Match = {
      gameId,
      roomCode,
      state: 'FINISHED',
      difficulty,
      durationSeconds,
      overtimeCount,
      overtimeSeconds,
      totalSeconds,
      startedAt: new Date(result.startsAt),
      finishedAt: new Date(result.periodEndsAt),
      reason,
      winnerRole: seats.find((s) => s.id === result.winnerId)?.role ?? null,
    };
    const participants = seats.map(({ id, role, userId }) => {
      const { score, attempts } = result.players.find((p) => p.id === id)!;
      return { gameId, role, userId, score, attempts };
    });

    const backoff = [100, 500];
    for (let attempt = 0; ; attempt++) {
      try {
        await this.insert(match, participants);
        return;
      } catch (error) {
        if (error instanceof ResultConflict || attempt >= backoff.length)
          throw error;
        this.logger.warn(
          'Retrying match save gameId=' +
            gameId +
            ' after attempt ' +
            (attempt + 1),
        );
        await delay(backoff[attempt]);
      }
    }
  }

  private async insert(match: Match, participants: MatchParticipant[]) {
    try {
      await this.db.$transaction([
        this.db.match.create({ data: match }),
        ...participants.map((data) =>
          this.db.matchParticipant.create({ data }),
        ),
      ]);
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'P2002'
      ))
        throw error;
      // Read outside the failed transaction, including a concurrent winner's rows.
      const existing = await this.db.match.findUnique({
        where: { gameId: match.gameId },
        include: { participants: true },
      });
      if (!existing) throw error;
      const { participants: saved, ...stored } = existing;
      if (
        !isDeepStrictEqual(stored, match) ||
        saved.length !== participants.length ||
        !participants.every((p) =>
          isDeepStrictEqual(
            saved.find((s) => s.role === p.role),
            p,
          ),
        )
      ) {
        throw new ResultConflict('Different result for gameId=' + match.gameId);
      }
    }
  }
}
