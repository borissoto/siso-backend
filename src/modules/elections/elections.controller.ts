import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import { FastifyRequest } from 'fastify';
import { AllowInactiveTenantMember } from '../../common/decorators/allow-inactive-tenant-member.decorator';
import { RequireTenant } from '../../common/decorators/require-tenant.decorator';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import {
  CastVoteDto,
  CloseElectionDto,
  CreateConvocationDto,
  CreateElectionDto,
  OpenElectionTableDto,
} from './dto/elections.dto';
import { ElectionsService } from './elections.service';

interface TenantRequest extends FastifyRequest {
  tenant: { organizacionId: string; miembroId: string };
}

@Controller({ path: 'organizations/:orgId/elections', version: '1' })
@RequireTenant()
export class OrganizationElectionsController {
  constructor(private readonly elections: ElectionsService) {}

  @Post()
  create(@Param('orgId') orgId: string, @Body() input: CreateElectionDto) {
    return this.elections.createElection(orgId, input);
  }
}

@Controller({ path: 'elections', version: '1' })
@RequireTenant()
export class ElectionsController {
  constructor(private readonly elections: ElectionsService) {}

  @Post(':id/convocation')
  createConvocation(
    @Param('id') electionId: string,
    @Req() request: TenantRequest,
    @Body() input: CreateConvocationDto,
  ) {
    return this.elections.createConvocation(
      electionId,
      request.tenant.organizacionId,
      input,
    );
  }

  @Post(':id/tables')
  openTable(
    @Param('id') electionId: string,
    @Req() request: TenantRequest,
    @Body() input: OpenElectionTableDto,
  ) {
    return this.elections.openTable(
      electionId,
      request.tenant.organizacionId,
      input,
    );
  }

  @Post(':id/votes')
  @AllowInactiveTenantMember()
  @UseInterceptors(IdempotencyInterceptor)
  vote(
    @Param('id') electionId: string,
    @Req() request: TenantRequest,
    @Body() input: CastVoteDto,
  ) {
    return this.elections.castVote(
      electionId,
      request.tenant.organizacionId,
      request.tenant.miembroId,
      input,
    );
  }

  @Post(':id/close')
  close(
    @Param('id') electionId: string,
    @Req() request: TenantRequest,
    @Body() input: CloseElectionDto,
  ) {
    return this.elections.closeElection(
      electionId,
      request.tenant.organizacionId,
      input,
    );
  }

  @Get(':id/results')
  results(@Param('id') electionId: string, @Req() request: TenantRequest) {
    return this.elections.getResults(electionId, request.tenant.organizacionId);
  }
}
