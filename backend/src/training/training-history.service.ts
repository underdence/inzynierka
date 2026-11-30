import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { toTrainingResultData } from './to-training-result-data';
import type { TrainingSession } from './training.types';
import type { TrainingResult } from '../generated/prisma/client.js';

@Injectable()
export class TrainingHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async saveFinishedSession(session: TrainingSession): Promise<void> {
    if (session.playerType !== 'user') {
      return;
    }

    if (Date.now() < session.endsAt) {
      return;
    }

    const data = toTrainingResultData(session);

    await this.prisma.trainingResult.createMany({
      data: [data],
      skipDuplicates: true,
    });
  }

  async findRecentByUser(userId: string): Promise<TrainingResult[]> {
    return this.prisma.trainingResult.findMany({
      where: {
        userId: userId,
      },
      orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
  }
}
