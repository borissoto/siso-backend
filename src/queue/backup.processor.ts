import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { MinioService } from '../storage/minio.service';

interface BackupJob {
  encryptedSourceObjectName: string;
  backupObjectName: string;
}

@Processor('backups')
export class BackupProcessor extends WorkerHost {
  constructor(private readonly minio: MinioService) {
    super();
  }

  async process(job: Job<BackupJob>): Promise<void> {
    const { encryptedSourceObjectName, backupObjectName } = job.data;
    if (
      !encryptedSourceObjectName.startsWith('staging/backups/') ||
      !backupObjectName.startsWith('backups/') ||
      encryptedSourceObjectName === backupObjectName
    ) {
      throw new Error('Backup job must copy a staged encrypted backup');
    }

    const metadata = (
      await this.minio.client.statObject(
        this.minio.bucket,
        encryptedSourceObjectName,
      )
    ).metaData;
    if (metadata['x-amz-meta-siso-encryption'] !== 'aes-256-gcm') {
      throw new Error(
        'Backup source must be encrypted with AES-256-GCM before it is queued',
      );
    }

    await this.minio.client.copyObject(
      this.minio.bucket,
      backupObjectName,
      `/${this.minio.bucket}/${encryptedSourceObjectName}`,
    );
  }
}
