import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { REQUIRE_TENANT_KEY } from '../decorators/require-tenant.decorator';
import { ALLOW_INACTIVE_TENANT_MEMBER_KEY } from '../decorators/allow-inactive-tenant-member.decorator';
import { SKIP_TENANT_KEY } from '../decorators/skip-tenant.decorator';
import { PrismaService } from '../../database/prisma.service';
import { TenantGuard } from './tenant.guard';

function createContext(
  request: Record<string, unknown>,
  handler: () => undefined = () => undefined,
  requireTenant = false,
  allowInactiveMember = false,
  skipTenant = false,
): ExecutionContext {
  class TestController {}
  if (requireTenant) Reflect.defineMetadata(REQUIRE_TENANT_KEY, true, TestController);
  if (allowInactiveMember) {
    Reflect.defineMetadata(ALLOW_INACTIVE_TENANT_MEMBER_KEY, true, handler);
  }
  if (skipTenant) Reflect.defineMetadata(SKIP_TENANT_KEY, true, handler);

  return {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => handler,
    getClass: () => TestController,
  } as unknown as ExecutionContext;
}

describe('TenantGuard', () => {
  const organizationA = '00000000-0000-4000-8000-000000000001';
  const organizationB = '00000000-0000-4000-8000-000000000002';
  const prisma = { miembro: { findFirst: jest.fn() } };
  let guard: TenantGuard;

  beforeEach(() => {
    jest.clearAllMocks();
    guard = new TenantGuard(prisma as unknown as PrismaService, new Reflector());
  });

  it('attaches membership context for an active organization member', async () => {
    const request: Record<string, unknown> = {
      headers: { 'x-organization-id': organizationA },
      user: { userId: 'user-1' },
    };
    prisma.miembro.findFirst.mockResolvedValue({
      id: 'member-1',
      organizacionId: organizationA,
      nivelId: 'level-1',
      rol: 'ADMIN',
    });

    await expect(guard.canActivate(createContext(request))).resolves.toBe(true);
    expect(prisma.miembro.findFirst).toHaveBeenCalledWith({
      where: {
        usuarioId: 'user-1',
        organizacionId: organizationA,
        estadoVida: 'ACTIVO',
      },
      select: { id: true, organizacionId: true, nivelId: true, rol: true },
    });
    expect(request.tenant).toEqual({
      organizacionId: organizationA,
      miembroId: 'member-1',
      nivelId: 'level-1',
      rol: 'ADMIN',
    });
  });

  it('forbids users without an active membership', async () => {
    prisma.miembro.findFirst.mockResolvedValue(null);
    const request = {
      headers: { 'x-organization-id': organizationA },
      user: { userId: 'user-1' },
    };

    await expect(guard.canActivate(createContext(request))).rejects.toThrow(
      new ForbiddenException('No perteneces a esta organización o no estás activo'),
    );
  });

  it('attaches tenant context for inactive members on explicitly allowed handlers', async () => {
    const handler = () => undefined;
    const request: Record<string, unknown> = {
      headers: { 'x-organization-id': organizationA },
      user: { userId: 'user-1' },
    };
    prisma.miembro.findFirst.mockResolvedValue({
      id: 'member-1',
      organizacionId: organizationA,
      nivelId: 'level-1',
      rol: 'MEMBER',
    });

    await expect(guard.canActivate(createContext(request, handler, true, true))).resolves.toBe(true);
    expect(prisma.miembro.findFirst).toHaveBeenCalledWith({
      where: { usuarioId: 'user-1', organizacionId: organizationA },
      select: { id: true, organizacionId: true, nivelId: true, rol: true },
    });
  });

  it('forbids an organization A member from requesting organization B members', async () => {
    const request = {
      headers: { 'x-organization-id': organizationB },
      params: { orgId: organizationB },
      user: { userId: 'user-a' },
    };
    prisma.miembro.findFirst.mockResolvedValue(null);

    await expect(
      guard.canActivate(createContext(request, undefined, true)),
    ).rejects.toThrow(
      new ForbiddenException('No perteneces a esta organización o no estás activo'),
    );
    expect(prisma.miembro.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          usuarioId: 'user-a',
          organizacionId: organizationB,
          estadoVida: 'ACTIVO',
        },
      }),
    );
  });

  it('does not require organization context on unscoped routes', async () => {
    await expect(guard.canActivate(createContext({ headers: {} }))).resolves.toBe(true);
    expect(prisma.miembro.findFirst).not.toHaveBeenCalled();
  });

  it('ignores organization context on user-scoped routes that skip tenant resolution', async () => {
    const handler = () => undefined;
    await expect(
      guard.canActivate(
        createContext(
          {
            headers: { 'x-organization-id': 'malformed-org-context' },
            user: { userId: 'user-1' },
          },
          handler,
          false,
          false,
          true,
        ),
      ),
    ).resolves.toBe(true);
    expect(prisma.miembro.findFirst).not.toHaveBeenCalled();
  });

  it('rejects organization context without an authenticated user', async () => {
    await expect(
      guard.canActivate(createContext({ headers: { 'x-organization-id': organizationA } })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('requires the organization header on tenant-protected routes', async () => {
    await expect(
      guard.canActivate(createContext({ headers: {} }, undefined, true)),
    ).rejects.toThrow(new BadRequestException('X-Organization-Id header is required'));
  });

  it('rejects a malformed organization header before querying membership', async () => {
    await expect(
      guard.canActivate(
        createContext({
          headers: { 'x-organization-id': 'not-a-uuid' },
          user: { userId: 'user-1' },
        }),
      ),
    ).rejects.toThrow(new BadRequestException('X-Organization-Id must be a UUID'));
    expect(prisma.miembro.findFirst).not.toHaveBeenCalled();
  });

  it('does not require tenant context on public routes', async () => {
    const publicHandler = () => undefined;
    Reflect.defineMetadata(IS_PUBLIC_KEY, true, publicHandler);

    await expect(
      guard.canActivate(
        createContext({ headers: { 'x-organization-id': organizationA } }, publicHandler),
      ),
    ).resolves.toBe(true);
    expect(prisma.miembro.findFirst).not.toHaveBeenCalled();
  });
});
