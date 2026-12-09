import { HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { RedisService } from '../../cache/redis.service';
import { PrismaService } from '../../database/prisma.service';
import { NivelAgregacionEstadistica } from '@prisma/client';
import { REQUIRE_TENANT_KEY } from '../../common/decorators/require-tenant.decorator';
import { OrganizationsController } from '../organizations/organizations.controller';
import { StatsConsentController } from './stats-consent.controller';
import { StatsService } from './stats.service';

describe('StatsService', () => {
  const prisma = {
    $queryRaw: jest.fn(),
    consentimientoEstadistica: { upsert: jest.fn() },
  };
  const redis = { client: { get: jest.fn(), set: jest.fn() } };
  let service: StatsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new StatsService(
      prisma as unknown as PrismaService,
      redis as unknown as RedisService,
    );
  });

  it('requires a tenant for organization stats and consent and returns no consent body', () => {
    const reflector = new Reflector();
    expect(
      reflector.get(
        REQUIRE_TENANT_KEY,
        OrganizationsController.prototype.getStats,
      ),
    ).toBe(true);
    expect(
      reflector.get(
        REQUIRE_TENANT_KEY,
        StatsConsentController.prototype.setConsent,
      ),
    ).toBe(true);
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        StatsConsentController.prototype.setConsent,
      ),
    ).toBe(HttpStatus.NO_CONTENT);
  });

  it('returns and caches only department-level aggregate fields', async () => {
    redis.client.get.mockResolvedValue(null);
    prisma.$queryRaw.mockResolvedValue([
      {
        data: {
          departamento: 'La Paz',
          total_organizaciones: 12,
          miembros_activos: 80,
          total_miembros: 100,
          mandatos_vigentes: 15,
          total_mandatos: 20,
          documentos_publicos: 25,
          total_documentos: 30,
          ci: '1234567',
          nombreCompleto: 'Persona privada',
          usuarioId: 'private-user-id',
        },
      },
    ]);

    await expect(service.getStateStats()).resolves.toEqual({
      items: [
        {
          departamento: 'La Paz',
          total_organizaciones: 12,
          miembros_activos: 80,
          total_miembros: 100,
          mandatos_vigentes: 15,
          total_mandatos: 20,
          documentos_publicos: 25,
          total_documentos: 30,
        },
      ],
      nextCursor: null,
      hasMore: false,
    });
    expect(redis.client.set).toHaveBeenCalledWith(
      'stats:state:departments',
      JSON.stringify([
        {
          departamento: 'La Paz',
          total_organizaciones: 12,
          miembros_activos: 80,
          total_miembros: 100,
          mandatos_vigentes: 15,
          total_mandatos: 20,
          documentos_publicos: 25,
          total_documentos: 30,
        },
      ]),
      'EX',
      3600,
    );
  });

  it('paginates cached department aggregates with the department as cursor', async () => {
    redis.client.get.mockResolvedValue(
      JSON.stringify([
        { departamento: 'A', total_organizaciones: 1, miembros_activos: 1, total_miembros: 1, mandatos_vigentes: 1, total_mandatos: 1, documentos_publicos: 1, total_documentos: 1 },
        { departamento: 'B', total_organizaciones: 2, miembros_activos: 2, total_miembros: 2, mandatos_vigentes: 2, total_mandatos: 2, documentos_publicos: 2, total_documentos: 2 },
        { departamento: 'C', total_organizaciones: 3, miembros_activos: 3, total_miembros: 3, mandatos_vigentes: 3, total_mandatos: 3, documentos_publicos: 3, total_documentos: 3 },
      ]),
    );

    await expect(service.getStateStats('A', 1)).resolves.toEqual({
      items: [
        {
          departamento: 'B',
          total_organizaciones: 2,
          miembros_activos: 2,
          total_miembros: 2,
          mandatos_vigentes: 2,
          total_mandatos: 2,
          documentos_publicos: 2,
          total_documentos: 2,
        },
      ],
      nextCursor: 'B',
      hasMore: true,
    });
  });

  it('upserts tenant-scoped consent without returning a personal response', async () => {
    await expect(
      service.setConsent('organization-1', 'user-1', {
        comparte: true,
        nivelAgregacion: NivelAgregacionEstadistica.ESTADO,
      }),
    ).resolves.toBeUndefined();
    expect(prisma.consentimientoEstadistica.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          usuarioId_organizacionId: {
            usuarioId: 'user-1',
            organizacionId: 'organization-1',
          },
        },
        create: expect.objectContaining({
          usuarioId: 'user-1',
          organizacionId: 'organization-1',
          comparte: true,
          nivelAgregacion: NivelAgregacionEstadistica.ESTADO,
        }),
        select: { id: true },
      }),
    );
  });
});
