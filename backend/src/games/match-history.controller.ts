import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PlayerAuthGuard } from '../auth/player-auth.guard';
import type { PlayerRequest } from '../auth/player-request';
import { MatchHistoryService } from './match-history.service';

@Controller('matches')
@UseGuards(PlayerAuthGuard)
export class MatchHistoryController {
  constructor(private readonly history: MatchHistoryService) {}

  @Get('history')
  @Header('Cache-Control', 'no-store')
  getHistory(@Req() request: PlayerRequest) {
    if (request.player.type !== 'user') {
      throw new ForbiddenException(
        'Historia pojedynków jest dostępna po zalogowaniu.',
      );
    }
    return this.history.findRecentByUser(request.player.id);
  }
}
