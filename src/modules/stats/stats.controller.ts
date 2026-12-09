import { Controller, Get, Query } from '@nestjs/common';
import { ListStateStatsDto } from './dto/list-state-stats.dto';
import { StatsService } from './stats.service';

@Controller({ path: 'stats', version: '1' })
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Get('state')
  getStateStats(@Query() query: ListStateStatsDto) {
    return this.stats.getStateStats(query.cursor, query.limit);
  }
}
