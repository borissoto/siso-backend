import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { FastifyRequest } from 'fastify';
import { RequireTenant } from '../../common/decorators/require-tenant.decorator';
import { AnchorBatchDto } from './dto/anchor-batch.dto';
import { BlockchainService } from './blockchain.service';

interface TenantBlockchainRequest extends FastifyRequest {
  tenant: { organizacionId: string };
}

@Controller({ path: 'blockchain', version: '1' })
@RequireTenant()
export class BlockchainController {
  constructor(private readonly blockchain: BlockchainService) {}

  @Post('anchor-batch')
  @HttpCode(HttpStatus.ACCEPTED)
  anchorBatch(
    @Body() input: AnchorBatchDto,
    @Req() request: TenantBlockchainRequest,
  ) {
    return this.blockchain.enqueueAnchorBatch(
      input.hashes,
      request.tenant.organizacionId,
    );
  }

  @Get('anchor/:hash')
  getAnchorStatus(
    @Param('hash') hash: string,
    @Req() request: TenantBlockchainRequest,
  ) {
    return this.blockchain.getAnchorStatus(hash, request.tenant.organizacionId);
  }
}
