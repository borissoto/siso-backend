import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { MinioService } from '../storage/minio.service';

interface MediaUploadJob {
  stagedObjectName: string;
  objectName: string;
}

@Processor('media-upload')
export class MediaUploadProcessor extends WorkerHost {
  constructor(private readonly minio: MinioService) {
    super();
  }

  async process(job: Job<MediaUploadJob>): Promise<void> {
    const { stagedObjectName, objectName } = job.data;
    if (
      !stagedObjectName.startsWith('staging/media/') ||
      !objectName ||
      stagedObjectName === objectName
    ) {
      throw new Error('Media upload job contains invalid object names');
    }

    try {
      await this.minio.client.statObject(
        this.minio.bucket,
        stagedObjectName,
      );
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error.code === 'NotFound' || error.code === 'NoSuchKey')
      ) {
        await this.minio.client.statObject(this.minio.bucket, objectName);
        return;
      }
      throw error;
    }

    await this.minio.client.copyObject(
      this.minio.bucket,
      objectName,
      `/${this.minio.bucket}/${stagedObjectName}`,
    );
    await this.minio.client.removeObject(
      this.minio.bucket,
      stagedObjectName,
    );
  }
}
