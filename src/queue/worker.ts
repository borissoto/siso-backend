import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { CronSchedulerService } from './cron-scheduler.service';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  await app.get(CronSchedulerService).registerSchedules();
  app.enableShutdownHooks();
}

void bootstrap();
