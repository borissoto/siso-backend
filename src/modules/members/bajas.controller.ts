import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  PayloadTooLargeException,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { RequireTenant } from '../../common/decorators/require-tenant.decorator';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { FastifyRequest } from 'fastify';
import { BajasService } from './bajas.service';
import type { TenantContext } from './bajas.service';
import { RejectDeathDto } from './dto/reject-death.dto';

@Controller({ path: 'organizations/:orgId/members/:memberId/deceased', version: '1' })
@RequireTenant()
export class MemberDeceasedController {
  constructor(private readonly bajas: BajasService) {}

  @Post()
  async requestDeceased(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @CurrentTenant() tenant: TenantContext,
    @CurrentUser() user: { userId: string },
    @Req() request: FastifyRequest,
  ) {
    if (!request.isMultipart()) {
      throw new BadRequestException('La solicitud requiere multipart con el archivo evidencia');
    }

    let evidence: { buffer: Buffer; mimetype: string } | undefined;
    try {
      for await (const part of request.parts({
        limits: { fileSize: 10 * 1024 * 1024, files: 2 },
      })) {
        if (part.type !== 'file' || part.fieldname !== 'evidencia' || evidence) {
          throw new BadRequestException('Envíe un único archivo multipart en el campo evidencia');
        }
        const buffer = await part.toBuffer();
        if (part.file.truncated) {
          throw new PayloadTooLargeException('El archivo evidencia excede el límite de 10 MB');
        }
        evidence = { buffer, mimetype: part.mimetype };
      }
    } catch (error) {
      const fileTooLargeError = request.server.multipartErrors.RequestFileTooLargeError;
      if (error instanceof fileTooLargeError) {
        throw new PayloadTooLargeException('El archivo evidencia excede el límite de 10 MB');
      }
      throw error;
    }
    if (!evidence) {
      throw new BadRequestException('El archivo evidencia es obligatorio');
    }

    return this.bajas.requestDeceased(orgId, memberId, tenant, user.userId, evidence);
  }
}

@Controller({ path: 'bajas', version: '1' })
@RequireTenant()
export class BajasController {
  constructor(private readonly bajas: BajasService) {}

  @Post(':id/approve')
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentTenant() tenant: TenantContext,
    @CurrentUser() user: { userId: string },
  ) {
    return this.bajas.approve(id, tenant, user.userId);
  }

  @Post(':id/reject')
  rejectWithReason(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentTenant() tenant: TenantContext,
    @CurrentUser() user: { userId: string },
    @Body() input: RejectDeathDto,
  ) {
    return this.bajas.reject(id, tenant, user.userId, input.motivo);
  }

  @Get(':id/history')
  history(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentTenant() tenant: TenantContext,
  ) {
    return this.bajas.history(id, tenant);
  }
}
