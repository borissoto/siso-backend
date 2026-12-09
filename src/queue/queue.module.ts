import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { BackupProcessor } from './backup.processor';
import { CronProcessor } from './cron.processor';
import { CronSchedulerService } from './cron-scheduler.service';
import { MediaUploadProcessor } from './media-upload.processor';
import { DefaultQueueProcessor } from './queue.processor';

@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const redisUrl = new URL(
          config.get<string>('REDIS_URL', 'redis://localhost:6379'),
        );
        return {
          connection: {
            host: redisUrl.hostname,
            port: Number(redisUrl.port || 6379),
            username: redisUrl.username || undefined,
            password: redisUrl.password || undefined,
            tls: redisUrl.protocol === 'rediss:' ? {} : undefined,
          },
        };
      },
    }),
    BullModule.registerQueue(
      { name: 'default' },
      {
        name: 'push-notification',
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: 1000,
          removeOnFail: 5000,
        },
      },
      {
        name: 'push-notifications',
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: 1000,
          removeOnFail: 5000,
        },
      },
      { name: 'blockchain-anchor' },
      { name: 'media-upload' },
      { name: 'backups' },
      { name: 'cron' },
    ),
  ],
  providers: [
    DefaultQueueProcessor,
    MediaUploadProcessor,
    BackupProcessor,
    CronProcessor,
    CronSchedulerService,
  ],
  exports: [BullModule, CronSchedulerService],
})
export class QueueModule {}
