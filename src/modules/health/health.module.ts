import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TerminusModule } from '@nestjs/terminus';
import { QueueModule } from '../../queue/queue.module';
import { HealthController } from './health.controller';
import { MetricsController } from './metrics.controller';
import { MetricsInterceptor } from './metrics.interceptor';
import { MetricsService } from './metrics.service';
import { APP_INTERCEPTOR } from '@nestjs/core';

@Module({
	imports: [ConfigModule, TerminusModule, QueueModule],
	controllers: [HealthController, MetricsController],
	providers: [
		MetricsService,
		{ provide: APP_INTERCEPTOR, useClass: MetricsInterceptor },
	],
})
export class HealthModule {}