import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import { FastifyRequest } from 'fastify';
import { RequireTenant } from '../../common/decorators/require-tenant.decorator';
import { IdempotencyInterceptor } from '../../common/interceptors/request-idempotency.interceptor';
import { DeltaSyncRequestDto, SyncChangesQueryDto } from './dto/sync.dto';
import { SyncService } from './sync.service';

interface TenantSyncRequest extends FastifyRequest {
  user: { userId: string };
  tenant: { organizacionId: string; rol: string };
}

@Controller({ path: 'sync/changes', version: '1' })
@RequireTenant()
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(IdempotencyInterceptor)
  applyChanges(
    @Body() input: DeltaSyncRequestDto,
    @Req() request: TenantSyncRequest,
  ) {
    return this.sync.applyChanges(
      input,
      request.tenant.organizacionId,
      request.user.userId,
      request.tenant.rol,
    );
  }

  @Get()
  getChanges(
    @Query() query: SyncChangesQueryDto,
    @Req() request: TenantSyncRequest,
  ) {
    return this.sync.getChanges(
      query.orgId,
      query.since,
      query.cursor,
      request.tenant.organizacionId,
      query.limit,
    );
  }
}
