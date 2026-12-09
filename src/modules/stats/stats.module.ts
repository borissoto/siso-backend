import { Module } from '@nestjs/common';
import { StatsController } from './stats.controller';
import { StatsConsentController } from './stats-consent.controller';
import { StatsService } from './stats.service';

@Module({
  controllers: [StatsController, StatsConsentController],
  providers: [StatsService],
})
export class StatsModule {}
