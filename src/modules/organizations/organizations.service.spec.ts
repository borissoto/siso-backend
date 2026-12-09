import { ForbiddenException } from '@nestjs/common';
import { RedisService } from '../../cache/redis.service';
import { PrismaService } from '../../database/prisma.service';
import { CreateLevelDto } from './dto/create-level.dto';
import { ListOrganizationsDto } from './dto/list-organizations.dto';
import { OrganizationsService } from './organizations.service';

describe('OrganizationsService', () => {
  const transaction = {
    nivel: { findFirst: jest.fn(), create: jest.fn() },
  };
  const prisma = {
    organizacion: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    nivel: transaction.nivel,
    mandato: { findMany: jest.fn() },
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
  };
  const redis = { client: { get: jest.fn(), set: jest.fn() } };
  let service: OrganizationsService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(
      (work: (tx: typeof transaction) => Promise<unknown>) => work(transaction),
    );
    service = new OrganizationsService(
      prisma as unknown as PrismaService,
      redis as unknown as RedisService,
    );
  });

  it('uses the id cursor and fetches one extra row to determine hasMore', async () => {
    const organization = {
      id: '00000000-0000-4000-8000-000000000001',
      nombre: 'Asociación',
      sigla: 'ASO',
      tipo: 'ASOCIACION',
      departamento: 'La Paz',
      municipio: 'La Paz',
      personeriaUrl: 'https://example.test/personeria.pdf',
      estatutoUrl: 'https://example.test/estatuto.pdf',
      reglamentoUrl: 'https://example.test/reglamento.pdf',
      estado: 'ACTIVA',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    prisma.organizacion.findMany.mockResolvedValue([
      organization,
      { ...organization, id: '00000000-0000-4000-8000-000000000002' },
    ]);

    const result = await service.findAll({
      cursor: '00000000-0000-4000-8000-000000000000',
      limit: 1,
    } as ListOrganizationsDto);

    expect(prisma.organizacion.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { gt: '00000000-0000-4000-8000-000000000000' } },
        orderBy: { id: 'asc' },
        take: 2,
      }),
    );
    expect(result).toMatchObject({
      items: [{ id: organization.id }],
      nextCursor: organization.id,
      hasMore: true,
    });
  });

  it('creates a child level under the authority member level', async () => {
    transaction.nivel.findFirst
      .mockResolvedValueOnce({ id: 'parent-level', orden: 0 })
      .mockResolvedValueOnce({ orden: 1 });
    transaction.nivel.create.mockResolvedValue({
      id: 'child-level',
      nombreLocal: 'Comité',
      tipo: 'COMITE',
      padreId: 'parent-level',
      orden: 2,
    });

    await expect(
      service.createChildLevel(
        'organization-id',
        'parent-level',
        'PRESIDENTE',
        {
          padreId: 'parent-level',
          nombreLocal: ' Comité ',
          tipo: ' COMITE ',
        } as CreateLevelDto,
      ),
    ).resolves.toEqual({
      id: 'child-level',
      nombreLocal: 'Comité',
      tipo: 'COMITE',
      padreId: 'parent-level',
      orden: 2,
    });
    expect(transaction.nivel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizacionId: 'organization-id',
          nombreLocal: 'Comité',
          tipo: 'COMITE',
          padreId: 'parent-level',
          orden: 2,
        }),
      }),
    );
  });

  it('does not allow a regular member to create organizational levels', async () => {
    await expect(
      service.createChildLevel(
        'organization-id',
        '00000000-0000-4000-8000-000000000003',
        'MIEMBRO',
        {
          padreId: '00000000-0000-4000-8000-000000000003',
          nombreLocal: 'Comité',
          tipo: 'COMITE',
        } as CreateLevelDto,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('caches materialized-view statistics for five minutes', async () => {
    const stats = {
      miembros_activos: 8,
      total_miembros: 10,
      mandatos_vigentes: 2,
      total_mandatos: 3,
      documentos_publicos: 4,
      total_documentos: 5,
      ci: '1234567',
      nombreCompleto: 'Persona privada',
    };
    redis.client.get.mockResolvedValue(null);
    prisma.$queryRaw.mockResolvedValue([{ data: stats }]);

    const safeStats = {
      miembros_activos: 8,
      total_miembros: 10,
      mandatos_vigentes: 2,
      total_mandatos: 3,
      documentos_publicos: 4,
      total_documentos: 5,
    };
    await expect(service.getStats('organization-id')).resolves.toEqual(
      safeStats,
    );
    expect(redis.client.set).toHaveBeenCalledWith(
      'organizations:organization-id:stats',
      JSON.stringify(safeStats),
      'EX',
      300,
    );
  });
});
