import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Injectable()
export class CronSchedulerService {
  constructor(@InjectQueue('cron') private readonly queue: Queue) {}

  async registerSchedules(): Promise<void> {
    const schedules = [
      {
        id: 'refresh-materialized-views',
        name: 'refresh-materialized-views',
        pattern: '0 * * * *',
      },
      {
        id: 'cleanup-expired-sessions',
        name: 'cleanup-expired-sessions',
        pattern: '0 3 * * *',
      },
      {
        id: 'prune-old-audit',
        name: 'prune-old-audit',
        pattern: '0 3 * * 0',
      },
    ];

    await Promise.all(
      schedules.map(({ id, name, pattern }) =>
        this.queue.upsertJobScheduler(
          id,
          { pattern, tz: 'UTC' },
          {
            name,
            data: {},
            opts: {
              attempts: 3,
              backoff: { type: 'exponential', delay: 1000 },
              removeOnComplete: 100,
              removeOnFail: 1000,
            },
          },
        ),
      ),
    );
  }
}
