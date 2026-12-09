import { Module } from '@nestjs/common';
import { IdempotencyInterceptor } from '../../common/interceptors/request-idempotency.interceptor';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';

@Module({
  controllers: [SyncController],
  providers: [SyncService, IdempotencyInterceptor],
})
export class SyncModule {}
