import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { FastifyRequest } from 'fastify';
import { RequireTenant } from '../../common/decorators/require-tenant.decorator';
import { SetStatisticsConsentDto } from './dto/set-statistics-consent.dto';
import { StatsService } from './stats.service';

interface AuthenticatedStatsRequest extends FastifyRequest {
  user: { userId: string };
}

@Controller({ path: 'organizations/:orgId/consent', version: '1' })
export class StatsConsentController {
  constructor(private readonly stats: StatsService) {}

  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireTenant()
  setConsent(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() input: SetStatisticsConsentDto,
    @Req() request: AuthenticatedStatsRequest,
  ) {
    return this.stats.setConsent(orgId, request.user.userId, input);
  }
}
