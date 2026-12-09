import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isUUID } from 'class-validator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { REQUIRE_TENANT_KEY } from '../decorators/require-tenant.decorator';
import { ALLOW_INACTIVE_TENANT_MEMBER_KEY } from '../decorators/allow-inactive-tenant-member.decorator';
import { SKIP_TENANT_KEY } from '../decorators/skip-tenant.decorator';
import { PrismaService } from '../../database/prisma.service';

interface TenantRequest {
  headers: Record<string, string | string[] | undefined>;
  user?: { userId?: string };
  params?: Record<string, string | undefined>;
  tenant?: { organizacionId: string; miembroId: string; nivelId: string; rol: string };
}

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const skipTenant = this.reflector.getAllAndOverride<boolean>(SKIP_TENANT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skipTenant) return true;

    const tenantRequired = this.reflector.getAllAndOverride<boolean>(REQUIRE_TENANT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const allowInactiveMember = this.reflector.getAllAndOverride<boolean>(
      ALLOW_INACTIVE_TENANT_MEMBER_KEY,
      [context.getHandler(), context.getClass()],
    );
    const request = context.switchToHttp().getRequest<TenantRequest>();
    const header = request.headers['x-organization-id'];
    if (Array.isArray(header) && header.length !== 1) {
      throw new BadRequestException('X-Organization-Id must contain exactly one organization ID');
    }
    const organizacionId = Array.isArray(header) ? header[0] : header;
    if (!organizacionId) {
      if (tenantRequired) throw new BadRequestException('X-Organization-Id header is required');
      return true;
    }
    if (!isUUID(organizacionId)) {
      throw new BadRequestException('X-Organization-Id must be a UUID');
    }

    if (request.params?.orgId && request.params.orgId !== organizacionId) {
      throw new ForbiddenException('X-Organization-Id must match the organization in the route');
    }

    const usuarioId = request.user?.userId;
    if (!usuarioId) throw new UnauthorizedException('JWT user is required for organization access');

    const membershipWhere = { usuarioId, organizacionId };
    const miembro = await this.prisma.miembro.findFirst({
      where: allowInactiveMember ? membershipWhere : { ...membershipWhere, estadoVida: 'ACTIVO' },
      select: { id: true, organizacionId: true, nivelId: true, rol: true },
    });
    if (!miembro) {
      throw new ForbiddenException('No perteneces a esta organización o no estás activo');
    }

    request.tenant = {
      organizacionId: miembro.organizacionId,
      miembroId: miembro.id,
      nivelId: miembro.nivelId,
      rol: miembro.rol,
    };
    return true;
  }
}