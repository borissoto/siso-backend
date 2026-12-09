import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { RedisService } from '../../cache/redis.service';
import { PrismaService } from '../../database/prisma.service';
import { CreateOrganizationDto } from './dto/create-organization.dto';
import { CreateLevelDto } from './dto/create-level.dto';
import { ListOrganizationsDto } from './dto/list-organizations.dto';
import { UpdateOrganizationDto } from './dto/update-organization.dto';

const organizationSelect = {
  id: true,
  nombre: true,
  sigla: true,
  tipo: true,
  departamento: true,
  municipio: true,
  personeriaUrl: true,
  estatutoUrl: true,
  reglamentoUrl: true,
  estado: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.OrganizacionSelect;

const publicOrganizationSelect = {
  id: true,
  nombre: true,
  sigla: true,
  tipo: true,
  departamento: true,
  municipio: true,
  estado: true,
} satisfies Prisma.OrganizacionSelect;

type StatsRow = { data: unknown };
type OrganizationStats = {
  miembros_activos: number;
  total_miembros: number;
  mandatos_vigentes: number;
  total_mandatos: number;
  documentos_publicos: number;
  total_documentos: number;
};

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async create(input: CreateOrganizationDto, creatorId: string) {
    const organization = await this.prisma.$transaction(async (tx) => {
      const created = await tx.organizacion.create({
        data: {
          nombre: input.nombre,
          sigla: input.sigla,
          tipo: input.tipo,
          departamento: input.departamento,
          municipio: input.municipio,
          personeriaUrl: input.personeriaUrl,
          estatutoUrl: input.estatutoUrl,
          reglamentoUrl: input.reglamentoUrl,
          estado: input.estado ?? 'BORRADOR',
        },
        select: organizationSelect,
      });
      const level = await tx.nivel.create({
        data: {
          organizacionId: created.id,
          nombreLocal: 'Directiva',
          tipo: 'ORGANIZACION',
          orden: 0,
        },
        select: { id: true },
      });
      const fechaAlta = new Date();
      const memberHash = createHash('sha256')
        .update(
          JSON.stringify({
            usuarioId: creatorId,
            organizacionId: created.id,
            nivelId: level.id,
            rol: 'PRESIDENTE',
            fechaAlta: fechaAlta.toISOString(),
          }),
        )
        .digest('hex');
      await tx.miembro.create({
        data: {
          usuarioId: creatorId,
          organizacionId: created.id,
          nivelId: level.id,
          rol: 'PRESIDENTE',
          fechaAlta,
          audioConsentimientoUrl: '',
          hash: memberHash,
        },
        select: { id: true },
      });
      return created;
    });
    return this.toOrganizationResponse(organization);
  }

  async createChildLevel(
    organizacionId: string,
    parentLevelId: string,
    role: string,
    input: CreateLevelDto,
  ) {
    const normalizedRole = role.trim().toUpperCase();
    if (normalizedRole !== 'PRESIDENTE') {
      throw new ForbiddenException('Solo el presidente de la organización puede crear niveles');
    }
    const nombreLocal = input.nombreLocal.trim();
    const tipo = input.tipo.trim();
    if (!nombreLocal || !tipo) {
      throw new BadRequestException('El nombre y tipo del nivel no pueden estar vacíos');
    }

    return this.prisma.$transaction(async (tx) => {
      const parent = await tx.nivel.findFirst({
        where: { id: parentLevelId, organizacionId },
        select: { id: true, orden: true },
      });
      if (!parent) {
        throw new NotFoundException('Nivel superior no encontrado en la organización');
      }

      const lastSibling = await tx.nivel.findFirst({
        where: { organizacionId, padreId: parent.id },
        orderBy: { orden: 'desc' },
        select: { orden: true },
      });
      const level = await tx.nivel.create({
        data: {
          organizacionId,
          nombreLocal,
          tipo,
          padreId: parent.id,
          orden: (lastSibling?.orden ?? parent.orden) + 1,
        },
        select: { id: true, nombreLocal: true, tipo: true, padreId: true, orden: true },
      });
      return {
        id: level.id,
        nombreLocal: level.nombreLocal,
        tipo: level.tipo,
        padreId: level.padreId,
        orden: level.orden,
      };
    });
  }

  async findOne(id: string) {
    const organization = await this.prisma.organizacion.findUnique({
      where: { id },
      select: organizationSelect,
    });
    if (!organization)
      throw new NotFoundException('Organización no encontrada');
    return this.toOrganizationResponse(organization);
  }

  async update(id: string, input: UpdateOrganizationDto) {
    if (Object.keys(input).length === 0) {
      throw new BadRequestException(
        'Debe proporcionar al menos un campo para actualizar',
      );
    }

    const result = await this.prisma.organizacion.updateMany({
      where: { id },
      data: input,
    });
    if (result.count === 0)
      throw new NotFoundException('Organización no encontrada');
    return this.findOne(id);
  }

  async findAll({ cursor, limit }: ListOrganizationsDto) {
    const organizations = await this.prisma.organizacion.findMany({
      where: cursor ? { id: { gt: cursor } } : undefined,
      orderBy: { id: 'asc' },
      take: limit + 1,
      select: organizationSelect,
    });
    const hasMore = organizations.length > limit;
    const items = organizations
      .slice(0, limit)
      .map((organization) => this.toOrganizationResponse(organization));
    return {
      items,
      nextCursor: hasMore ? items[items.length - 1].id : null,
      hasMore,
    };
  }

  async findPublic(id: string) {
    const organization = await this.prisma.organizacion.findUnique({
      where: { id },
      select: publicOrganizationSelect,
    });
    if (!organization)
      throw new NotFoundException('Organización no encontrada');
    return organization;
  }

  async getStats(id: string): Promise<OrganizationStats> {
    const cacheKey = `organizations:${id}:stats`;
    const cached = await this.redis.client.get(cacheKey);
    if (cached !== null) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(cached);
      } catch (error) {
        if (error instanceof SyntaxError) {
          throw new ServiceUnavailableException(
            'La caché de estadísticas contiene JSON inválido',
          );
        }
        throw error;
      }
      return this.toOrganizationStats(parsed);
    }

    const rows = await this.prisma.$queryRaw<StatsRow[]>`
      SELECT jsonb_build_object(
        'miembros_activos', stats.miembros_activos,
        'total_miembros', stats.total_miembros,
        'mandatos_vigentes', stats.mandatos_vigentes,
        'total_mandatos', stats.total_mandatos,
        'documentos_publicos', stats.documentos_publicos,
        'total_documentos', stats.total_documentos
      ) AS data
      FROM mat_view_org_stats AS stats
      WHERE stats.organizacion_id = ${id}::uuid
      LIMIT 1
    `;
    if (!rows[0])
      throw new NotFoundException(
        'Estadísticas de organización no encontradas',
      );
    const stats = this.toOrganizationStats(rows[0].data);

    await this.redis.client.set(cacheKey, JSON.stringify(stats), 'EX', 300);
    return stats;
  }

  async getTransparency(id: string) {
    const stats = await this.getStats(id);
    const activeMembers = stats.miembros_activos;
    const totalMembers = stats.total_miembros;
    const currentMandates = stats.mandatos_vigentes;
    const totalMandates = stats.total_mandatos;
    const publicDocuments = stats.documentos_publicos;
    const totalDocuments = stats.total_documentos;

    return {
      organizacionId: id,
      indicadores: {
        miembrosActivos: activeMembers,
        porcentajeMiembrosActivos: this.percentage(activeMembers, totalMembers),
        mandatosVigentes: currentMandates,
        porcentajeMandatosVigentes: this.percentage(
          currentMandates,
          totalMandates,
        ),
        documentosPublicos: publicDocuments,
        porcentajeDocumentosPublicos: this.percentage(
          publicDocuments,
          totalDocuments,
        ),
      },
    };
  }

  async getDirectory(id: string, { cursor, limit }: ListOrganizationsDto) {
    const organization = await this.prisma.organizacion.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!organization)
      throw new NotFoundException('Organización no encontrada');

    const now = new Date();
    const mandates = await this.prisma.mandato.findMany({
      where: {
        organizacionId: id,
        ...(cursor ? { id: { gt: cursor } } : {}),
        estado: 'VIGENTE',
        fechaInicio: { lte: now },
        fechaFin: { gte: now },
        autoridad: { estadoVida: 'ACTIVO' },
      },
      orderBy: { id: 'asc' },
      take: limit + 1,
      select: {
        id: true,
        fechaInicio: true,
        fechaFin: true,
        autoridad: {
          select: {
            usuario: { select: { nombreCompleto: true } },
          },
        },
        cargo: { select: { nombreLocal: true } },
      },
    });

    const hasMore = mandates.length > limit;
    const items = mandates.slice(0, limit).map((mandate) => ({
      mandatoId: mandate.id,
      autoridad: mandate.autoridad.usuario.nombreCompleto,
      cargo: mandate.cargo.nombreLocal,
      fechaInicio: mandate.fechaInicio,
      fechaFin: mandate.fechaFin,
    }));

    return {
      items,
      nextCursor: hasMore ? items[items.length - 1].mandatoId : null,
      hasMore,
    };
  }

  private toOrganizationResponse(
    organization: Prisma.OrganizacionGetPayload<{
      select: typeof organizationSelect;
    }>,
  ) {
    return {
      id: organization.id,
      nombre: organization.nombre,
      sigla: organization.sigla,
      tipo: organization.tipo,
      departamento: organization.departamento,
      municipio: organization.municipio,
      personeriaUrl: organization.personeriaUrl,
      estatutoUrl: organization.estatutoUrl,
      reglamentoUrl: organization.reglamentoUrl,
      estado: organization.estado,
      createdAt: organization.createdAt,
      updatedAt: organization.updatedAt,
    };
  }

  private toOrganizationStats(value: unknown): OrganizationStats {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new ServiceUnavailableException(
        'La vista o caché de estadísticas tiene un formato inválido',
      );
    }

    const stats = value as Record<string, unknown>;
    return {
      miembros_activos: this.getCount(stats, 'miembros_activos'),
      total_miembros: this.getCount(stats, 'total_miembros'),
      mandatos_vigentes: this.getCount(stats, 'mandatos_vigentes'),
      total_mandatos: this.getCount(stats, 'total_mandatos'),
      documentos_publicos: this.getCount(stats, 'documentos_publicos'),
      total_documentos: this.getCount(stats, 'total_documentos'),
    };
  }

  private getCount(
    stats: Record<string, unknown>,
    key: keyof OrganizationStats,
  ): number {
    const value = stats[key];
    const count = typeof value === 'string' ? Number(value) : value;
    if (
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < 0
    ) {
      throw new ServiceUnavailableException(
        `La vista de estadísticas no contiene un contador válido: ${key}`,
      );
    }
    return count;
  }

  private percentage(numerator: number, denominator: number): number | null {
    return denominator === 0
      ? null
      : Math.round((numerator / denominator) * 10000) / 100;
  }
}
