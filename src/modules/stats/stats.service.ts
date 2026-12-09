import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { RedisService } from '../../cache/redis.service';
import { PrismaService } from '../../database/prisma.service';
import { SetStatisticsConsentDto } from './dto/set-statistics-consent.dto';

const STATE_STATS_CACHE_KEY = 'stats:state:departments';
const STATE_STATS_TTL_SECONDS = 3600;
const STATE_COUNT_FIELDS = [
  'total_organizaciones',
  'miembros_activos',
  'total_miembros',
  'mandatos_vigentes',
  'total_mandatos',
  'documentos_publicos',
  'total_documentos',
] as const;

type StateCountField = (typeof STATE_COUNT_FIELDS)[number];
type StateDepartmentStats = { departamento: string } & Record<
  StateCountField,
  number
>;
type StateStatsRow = { data: unknown };

@Injectable()
export class StatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async getStateStats(
    cursor?: string,
    limit = 20,
  ): Promise<{
    items: StateDepartmentStats[];
    nextCursor: string | null;
    hasMore: boolean;
  }> {
    let allItems: StateDepartmentStats[];
    const cached = await this.redis.client.get(STATE_STATS_CACHE_KEY);
    if (cached !== null) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(cached) as unknown;
      } catch (error) {
        if (error instanceof SyntaxError) {
          throw new ServiceUnavailableException(
            'La caché de estadísticas estatales contiene JSON inválido',
          );
        }
        throw error;
      }

      allItems = this.mapStateRows(parsed);
    } else {
      const rows = await this.prisma.$queryRaw<StateStatsRow[]>`
        SELECT jsonb_build_object(
          'departamento', stats.departamento,
          'total_organizaciones', stats.total_organizaciones,
          'miembros_activos', stats.miembros_activos,
          'total_miembros', stats.total_miembros,
          'mandatos_vigentes', stats.mandatos_vigentes,
          'total_mandatos', stats.total_mandatos,
          'documentos_publicos', stats.documentos_publicos,
          'total_documentos', stats.total_documentos
        ) AS data
        FROM mat_view_state_stats AS stats
        ORDER BY stats.departamento
      `;
      allItems = this.mapStateRows(rows.map((row) => row.data));

      await this.redis.client.set(
        STATE_STATS_CACHE_KEY,
        JSON.stringify(allItems),
        'EX',
        STATE_STATS_TTL_SECONDS,
      );
    }

    const cursorIndex = cursor
      ? allItems.findIndex((item) => item.departamento === cursor)
      : -1;
    if (cursor && cursorIndex === -1) {
      throw new BadRequestException('cursor no válido para estadísticas estatales');
    }
    const start = cursorIndex + 1;
    const page = allItems.slice(start, start + limit + 1);
    const hasMore = page.length > limit;
    const items = page.slice(0, limit);
    return {
      items,
      nextCursor: hasMore ? items[items.length - 1]?.departamento ?? null : null,
      hasMore,
    };
  }

  async setConsent(
    organizacionId: string,
    usuarioId: string,
    input: SetStatisticsConsentDto,
  ): Promise<void> {
    await this.prisma.consentimientoEstadistica.upsert({
      where: {
        usuarioId_organizacionId: { usuarioId, organizacionId },
      },
      create: {
        usuarioId,
        organizacionId,
        comparte: input.comparte,
        nivelAgregacion: input.nivelAgregacion,
      },
      update: {
        comparte: input.comparte,
        nivelAgregacion: input.nivelAgregacion,
        fecha: new Date(),
      },
      select: { id: true },
    });
  }

  private mapStateRows(value: unknown): StateDepartmentStats[] {
    if (!Array.isArray(value)) {
      throw new ServiceUnavailableException(
        'La vista o caché de estadísticas estatales tiene un formato inválido',
      );
    }

    return value.map((row) => this.mapStateRow(row));
  }

  private mapStateRow(value: unknown): StateDepartmentStats {
    if (!this.isObject(value)) {
      throw new ServiceUnavailableException(
        'La vista de estadísticas estatales contiene una fila inválida',
      );
    }
    const departamento = value.departamento;
    if (typeof departamento !== 'string' || !departamento.trim()) {
      throw new ServiceUnavailableException(
        'La vista de estadísticas estatales no contiene un departamento válido',
      );
    }

    const counts = {} as Record<StateCountField, number>;
    for (const field of STATE_COUNT_FIELDS) {
      counts[field] = this.getCount(value[field], field);
    }
    return { departamento, ...counts };
  }

  private getCount(value: unknown, field: string): number {
    const count = typeof value === 'string' ? Number(value) : value;
    if (
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < 0
    ) {
      throw new ServiceUnavailableException(
        `La vista de estadísticas no contiene un contador válido: ${field}`,
      );
    }
    return count;
  }

  private isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
