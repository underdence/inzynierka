import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class MatchHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async findRecentByUser(userId: string) {
    const entries = await this.prisma.matchParticipant.findMany({
      where: { userId, match: { state: 'FINISHED' } },
      orderBy: [{ match: { finishedAt: 'desc' } }, { gameId: 'desc' }],
      take: 20,
      select: {
        gameId: true,
        role: true,
        score: true,
        attempts: true,
        match: {
          select: {
            finishedAt: true,
            difficulty: true,
            durationSeconds: true,
            overtimeCount: true,
            overtimeSeconds: true,
            totalSeconds: true,
            reason: true,
            winnerRole: true,
            participants: {
              select: { role: true, score: true, attempts: true },
            },
          },
        },
      },
    });

    return entries.map(({ gameId, role, score, attempts, match }) => {
      const { participants, winnerRole, ...details } = match;
      const opponent = participants.find((player) => player.role !== role);
      if (!opponent) throw new Error('Missing opponent for gameId=' + gameId);
      return {
        gameId,
        ...details,
        outcome:
          winnerRole === null ? 'DRAW' : winnerRole === role ? 'WIN' : 'LOSS',
        score,
        attempts,
        opponent: { score: opponent.score, attempts: opponent.attempts },
      };
    });
  }
}
