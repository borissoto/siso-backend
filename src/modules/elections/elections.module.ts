import { Module } from '@nestjs/common';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import {
  ElectionsController,
  OrganizationElectionsController,
} from './elections.controller';
import { ElectionsService } from './elections.service';

@Module({
  controllers: [OrganizationElectionsController, ElectionsController],
  providers: [ElectionsService, IdempotencyInterceptor],
})
export class ElectionsModule {}
