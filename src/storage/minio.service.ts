import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'minio';

@Injectable()
export class MinioService {
  readonly client: Client;
  readonly bucket: string;

  constructor(config: ConfigService) {
    this.client = new Client({
      endPoint: config.get<string>('MINIO_ENDPOINT', 'localhost'),
      port: config.get<number>('MINIO_PORT', 9000),
      useSSL: config.get<boolean>('MINIO_USE_SSL', false),
      accessKey: config.get<string>('MINIO_ACCESS_KEY', 'siso_minio'),
      secretKey: config.get<string>('MINIO_SECRET_KEY', 'change-this-minio-secret'),
    });
    this.bucket = config.get<string>('MINIO_BUCKET', 'siso-files');
  }
}