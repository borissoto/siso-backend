import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';

@Processor('default')
export class DefaultQueueProcessor extends WorkerHost {
  async process(job: Job): Promise<void> {
    if (!job.name) throw new Error('Queue job name is required');
  }
}