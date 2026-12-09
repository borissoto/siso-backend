import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SyncQueue } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { ChangeDto, DeltaSyncRequestDto } from './dto/sync.dto';

const SYNC_PAGE_SIZE = 100;
type Payload = Record<string, unknown>;

const ADMIN_ROLES = new Set(['ADMIN', 'OWNER', 'SUPERADMIN']);
const AUTHORITY_ROLES = new Set([
  'AUTORIDAD',
  'PRESIDENTE',
  'VICEPRESIDENTE',
  'SECRETARIO',
  'TESORERO',
  'DIRECTIVO',
  'DIRECTIVA',
]);

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(private readonly prisma: PrismaService) {}

  async applyChanges(
    input: DeltaSyncRequestDto,
    tenantOrganizacionId: string,
    usuarioId: string,
    rol: string,
  ) {
    this.assertSameOrganization(input.organizacionId, tenantOrganizacionId);
    this.assertSyncAuthority(rol);
    const processedOperationIds: string[] = [];
    const failedOperationIds: string[] = [];

    for (const change of input.changes) {
      const result = await this.applyOne(
        change,
        tenantOrganizacionId,
        usuarioId,
        rol.trim().toUpperCase(),
      );
      if (result === 'PROCESSED')
        processedOperationIds.push(change.operationId);
      else failedOperationIds.push(change.operationId);
    }

    const pulled = await this.pull(
      tenantOrganizacionId,
      input.lastSyncTimestamp,
      undefined,
      100,
    );
    return {
      processedOperationIds,
      failedOperationIds,
      changes: pulled.items,
      nextCursor: pulled.nextCursor,
      hasMore: pulled.hasMore,
    };
  }

  async getChanges(
    organizacionId: string,
    since: string,
    cursor: string | undefined,
    tenantOrganizacionId: string,
    limit = 20,
  ) {
    this.assertSameOrganization(organizacionId, tenantOrganizacionId);
    return this.pull(organizacionId, since, cursor, limit);
  }

  private async applyOne(
    change: ChangeDto,
    organizacionId: string,
    usuarioId: string,
    rol: string,
  ): Promise<'PROCESSED' | 'FAILED'> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.syncQueue.findUnique({
          where: { operationId: change.operationId },
          select: { organizacionId: true, estado: true },
        });
        if (existing) {
          if (existing.organizacionId !== organizacionId) {
            this.logger.warn(
              'Sync operation ID is already owned by another organization',
            );
            return 'FAILED';
          }
          return existing.estado === 'PROCESSED' ? 'PROCESSED' : 'FAILED';
        }

        await this.applyEntityChange(
          tx,
          change,
          organizacionId,
          usuarioId,
          rol,
        );
        await tx.syncQueue.create({
          data: {
            operationId: change.operationId,
            organizacionId,
            entityType: change.entityType,
            entityId: change.entityId,
            operation: change.operation,
            payload: this.serializePayload(change.payload),
            estado: 'PROCESSED',
          },
        });
        return 'PROCESSED';
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        const existing = await this.prisma.syncQueue.findUnique({
          where: { operationId: change.operationId },
          select: { organizacionId: true, estado: true },
        });
        if (existing) {
          return existing.organizacionId === organizacionId &&
            existing.estado === 'PROCESSED'
            ? 'PROCESSED'
            : 'FAILED';
        }
      }

      this.logger.warn(
        `Sync operation ${change.operationId} failed: ${this.errorMessage(error)}`,
      );
      await this.recordFailure(change, organizacionId);
      return 'FAILED';
    }
  }

  private async applyEntityChange(
    tx: Prisma.TransactionClient,
    change: ChangeDto,
    organizacionId: string,
    usuarioId: string,
    rol: string,
  ): Promise<void> {
    const payload = this.asPayload(change.payload);
    switch (change.entityType) {
      case 'ANUNCIO':
        await this.applyAnnouncement(
          tx,
          change,
          payload,
          organizacionId,
          usuarioId,
        );
        return;
      case 'DOCUMENTO':
        await this.applyDocument(tx, change, payload, organizacionId);
        return;
      case 'NOTICIA':
        await this.applyNews(
          tx,
          change,
          payload,
          organizacionId,
          usuarioId,
          rol,
        );
        return;
      default:
        this.assertNever(change.entityType);
    }
  }

  private async applyAnnouncement(
    tx: Prisma.TransactionClient,
    change: ChangeDto,
    payload: Payload,
    organizacionId: string,
    usuarioId: string,
  ): Promise<void> {
    if (change.operation === 'CREATE') {
      this.assertAllowedKeys(payload, ['titulo', 'contenido']);
      await tx.anuncio.create({
        data: {
          id: change.entityId,
          organizacionId,
          autorId: usuarioId,
          titulo: this.requiredString(payload, 'titulo'),
          contenido: this.requiredString(payload, 'contenido'),
          estado: 'BORRADOR',
        },
      });
      return;
    }
    if (change.operation === 'UPDATE') {
      this.assertAllowedKeys(payload, ['titulo', 'contenido']);
      const data: Prisma.AnuncioUpdateManyMutationInput = {};
      if (payload.titulo !== undefined)
        data.titulo = this.stringValue(payload.titulo, 'titulo');
      if (payload.contenido !== undefined) {
        data.contenido = this.stringValue(payload.contenido, 'contenido');
      }
      await this.updateScoped(
        () =>
          tx.anuncio.updateMany({
            where: { id: change.entityId, organizacionId },
            data,
          }),
        data,
      );
      return;
    }
    await this.deleteScoped(() =>
      tx.anuncio.deleteMany({ where: { id: change.entityId, organizacionId } }),
    );
  }

  private async applyDocument(
    tx: Prisma.TransactionClient,
    change: ChangeDto,
    payload: Payload,
    organizacionId: string,
  ): Promise<void> {
    const writableKeys = [
      'tipo',
      'nivelId',
      'versionActual',
      'archivoUrl',
      'hash',
      'acceso',
      'fecha',
    ];
    if (change.operation === 'CREATE') {
      this.assertAllowedKeys(payload, writableKeys);
      const nivelId = this.optionalString(payload, 'nivelId');
      if (nivelId)
        await this.assertLevelBelongsToOrganization(
          tx,
          nivelId,
          organizacionId,
        );
      await tx.documento.create({
        data: {
          id: change.entityId,
          organizacionId,
          tipo: this.requiredString(payload, 'tipo'),
          nivelId,
          versionActual: this.requiredInteger(payload, 'versionActual'),
          archivoUrl: this.requiredString(payload, 'archivoUrl'),
          hash: this.requiredString(payload, 'hash'),
          acceso: this.requiredString(payload, 'acceso'),
          fecha: this.requiredDate(payload, 'fecha'),
        },
      });
      return;
    }
    if (change.operation === 'UPDATE') {
      this.assertAllowedKeys(payload, writableKeys);
      const data: Prisma.DocumentoUncheckedUpdateManyInput = {};
      if (payload.tipo !== undefined)
        data.tipo = this.stringValue(payload.tipo, 'tipo');
      if (payload.nivelId !== undefined) {
        const nivelId = this.optionalString(payload, 'nivelId');
        if (nivelId)
          await this.assertLevelBelongsToOrganization(
            tx,
            nivelId,
            organizacionId,
          );
        data.nivelId = nivelId;
      }
      if (payload.versionActual !== undefined) {
        data.versionActual = this.integerValue(
          payload.versionActual,
          'versionActual',
        );
      }
      if (payload.archivoUrl !== undefined) {
        data.archivoUrl = this.stringValue(payload.archivoUrl, 'archivoUrl');
      }
      if (payload.hash !== undefined)
        data.hash = this.stringValue(payload.hash, 'hash');
      if (payload.acceso !== undefined)
        data.acceso = this.stringValue(payload.acceso, 'acceso');
      if (payload.fecha !== undefined)
        data.fecha = this.dateValue(payload.fecha, 'fecha');
      await this.updateScoped(
        () =>
          tx.documento.updateMany({
            where: { id: change.entityId, organizacionId },
            data,
          }),
        data,
      );
      return;
    }
    await this.deleteScoped(() =>
      tx.documento.deleteMany({
        where: { id: change.entityId, organizacionId },
      }),
    );
  }

  private async applyNews(
    tx: Prisma.TransactionClient,
    change: ChangeDto,
    payload: Payload,
    organizacionId: string,
    usuarioId: string,
    rol: string,
  ): Promise<void> {
    const writableKeys = [
      'tipo',
      'titulo',
      'contenido',
      'categoria',
      'audioUrl',
      'fotoUrl',
      'videoUrl',
    ];
    if (change.operation === 'CREATE') {
      this.assertAllowedKeys(payload, writableKeys);
      await tx.noticia.create({
        data: {
          id: change.entityId,
          organizacionId,
          autorId: usuarioId,
          tipo: this.requiredString(payload, 'tipo'),
          titulo: this.requiredString(payload, 'titulo'),
          contenido: this.requiredString(payload, 'contenido'),
          categoria: this.requiredString(payload, 'categoria'),
          audioUrl: this.optionalString(payload, 'audioUrl'),
          fotoUrl: this.optionalString(payload, 'fotoUrl'),
          videoUrl: this.optionalString(payload, 'videoUrl'),
          estado: 'BORRADOR',
          fechaPublicacion: new Date(),
          hash: this.hash(JSON.stringify(payload)),
        },
      });
      return;
    }
    if (change.operation === 'UPDATE') {
      this.assertAllowedKeys(payload, writableKeys);
      await this.assertNewsOwnerOrAdmin(
        tx,
        change.entityId,
        organizacionId,
        usuarioId,
        rol,
      );
      const data: Prisma.NoticiaUpdateManyMutationInput = {};
      for (const key of ['tipo', 'titulo', 'contenido', 'categoria'] as const) {
        if (payload[key] !== undefined)
          data[key] = this.stringValue(payload[key], key);
      }
      for (const key of ['audioUrl', 'fotoUrl', 'videoUrl'] as const) {
        if (payload[key] !== undefined)
          data[key] = this.optionalString(payload, key);
      }
      if (Object.keys(data).length === 0) {
        throw new BadRequestException(
          'Debe proporcionar campos para actualizar la noticia',
        );
      }
      data.hash = this.hash(
        JSON.stringify({ payload, updatedAt: new Date().toISOString() }),
      );
      await this.updateScoped(
        () =>
          tx.noticia.updateMany({
            where: { id: change.entityId, organizacionId },
            data,
          }),
        data,
      );
      return;
    }
    await this.assertNewsOwnerOrAdmin(
      tx,
      change.entityId,
      organizacionId,
      usuarioId,
      rol,
    );
    const data: Prisma.NoticiaUpdateManyMutationInput = {
      estado: 'ARCHIVADA',
      hash: this.hash(
        JSON.stringify({ operation: 'ARCHIVE', at: new Date().toISOString() }),
      ),
    };
    await this.updateScoped(
      () =>
        tx.noticia.updateMany({
          where: { id: change.entityId, organizacionId },
          data,
        }),
      data,
    );
  }

  private async updateScoped(
    update: () => Promise<{ count: number }>,
    data: object,
  ): Promise<void> {
    if (Object.keys(data).length === 0) {
      throw new BadRequestException('Debe proporcionar campos para actualizar');
    }
    const result = await update();
    if (result.count === 0)
      throw new NotFoundException('Entidad de sincronización no encontrada');
  }

  private async deleteScoped(
    remove: () => Promise<{ count: number }>,
  ): Promise<void> {
    const result = await remove();
    if (result.count === 0)
      throw new NotFoundException('Entidad de sincronización no encontrada');
  }

  private async assertLevelBelongsToOrganization(
    tx: Prisma.TransactionClient,
    nivelId: string,
    organizacionId: string,
  ): Promise<void> {
    const nivel = await tx.nivel.findFirst({
      where: { id: nivelId, organizacionId },
      select: { id: true },
    });
    if (!nivel)
      throw new BadRequestException('El nivel no pertenece a la organización');
  }

  private async assertNewsOwnerOrAdmin(
    tx: Prisma.TransactionClient,
    entityId: string,
    organizacionId: string,
    usuarioId: string,
    rol: string,
  ): Promise<void> {
    const noticia = await tx.noticia.findFirst({
      where: { id: entityId, organizacionId },
      select: { autorId: true },
    });
    if (!noticia)
      throw new NotFoundException('Entidad de sincronización no encontrada');
    if (noticia.autorId !== usuarioId && !ADMIN_ROLES.has(rol)) {
      throw new ForbiddenException(
        'Solo el autor o un administrador puede modificar la noticia',
      );
    }
  }

  private async pull(
    organizacionId: string,
    since: string,
    cursor?: string,
    limit = SYNC_PAGE_SIZE,
  ) {
    const sinceDate = new Date(since);
    if (Number.isNaN(sinceDate.getTime())) {
      throw new BadRequestException('since debe ser una fecha válida');
    }

    let cursorRow: Pick<SyncQueue, 'id' | 'createdAt'> | null = null;
    if (cursor) {
      cursorRow = await this.prisma.syncQueue.findFirst({
        where: {
          id: cursor,
          organizacionId,
          estado: 'PROCESSED',
          createdAt: { gte: sinceDate },
        },
        select: { id: true, createdAt: true },
      });
      if (!cursorRow)
        throw new BadRequestException(
          'cursor no válido para esta organización y fecha',
        );
    }

    const records = await this.prisma.syncQueue.findMany({
      where: {
        organizacionId,
        estado: 'PROCESSED',
        createdAt: { gte: sinceDate },
        ...(cursorRow
          ? {
              OR: [
                { createdAt: { gt: cursorRow.createdAt } },
                { createdAt: cursorRow.createdAt, id: { gt: cursorRow.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      select: {
        id: true,
        operationId: true,
        entityType: true,
        entityId: true,
        operation: true,
        payload: true,
        createdAt: true,
      },
    });

    const hasMore = records.length > limit;
    const page = records.slice(0, limit);
    return {
      items: page.map((record) => ({
        operationId: record.operationId,
        entityType: record.entityType,
        entityId: record.entityId,
        operation: record.operation,
        payload: this.deserializePayload(record.payload),
        timestamp: record.createdAt.toISOString(),
      })),
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
      hasMore,
    };
  }

  private async recordFailure(
    change: ChangeDto,
    organizacionId: string,
  ): Promise<void> {
    try {
      await this.prisma.syncQueue.create({
        data: {
          operationId: change.operationId,
          organizacionId,
          entityType: change.entityType,
          entityId: change.entityId,
          operation: change.operation,
          payload: this.serializePayload(change.payload),
          estado: 'FAILED',
          intentos: 1,
        },
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        const existing = await this.prisma.syncQueue.findUnique({
          where: { operationId: change.operationId },
          select: { organizacionId: true },
        });
        if (existing) return;
      }
      this.logger.error(
        `Could not persist failed sync operation ${change.operationId}: ${this.errorMessage(error)}`,
      );
      throw new InternalServerErrorException(
        'No se pudo registrar la operación de sincronización fallida',
      );
    }
  }

  private asPayload(payload: unknown): Payload {
    if (payload === undefined) return {};
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException('payload debe ser un objeto JSON');
    }
    return payload as Payload;
  }

  private assertAllowedKeys(payload: Payload, allowed: string[]): void {
    const unsupported = Object.keys(payload).find(
      (key) => !allowed.includes(key),
    );
    if (unsupported)
      throw new BadRequestException(
        `Campo no permitido en sincronización: ${unsupported}`,
      );
  }

  private requiredString(payload: Payload, key: string): string {
    if (!(key in payload))
      throw new BadRequestException(`Falta el campo obligatorio ${key}`);
    return this.stringValue(payload[key], key);
  }

  private stringValue(value: unknown, key: string): string {
    if (typeof value !== 'string' || value.length === 0) {
      throw new BadRequestException(`${key} debe ser una cadena no vacía`);
    }
    return value;
  }

  private optionalString(payload: Payload, key: string): string | null {
    const value = payload[key];
    if (value === undefined || value === null) return null;
    return this.stringValue(value, key);
  }

  private requiredInteger(payload: Payload, key: string): number {
    if (!(key in payload))
      throw new BadRequestException(`Falta el campo obligatorio ${key}`);
    return this.integerValue(payload[key], key);
  }

  private integerValue(value: unknown, key: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      throw new BadRequestException(`${key} debe ser un número entero`);
    }
    return value;
  }

  private requiredDate(payload: Payload, key: string): Date {
    if (!(key in payload))
      throw new BadRequestException(`Falta el campo obligatorio ${key}`);
    return this.dateValue(payload[key], key);
  }

  private dateValue(value: unknown, key: string): Date {
    if (typeof value !== 'string' && !(value instanceof Date)) {
      throw new BadRequestException(`${key} debe ser una fecha válida`);
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`${key} debe ser una fecha válida`);
    }
    return date;
  }

  private assertSameOrganization(expected: string, actual: string): void {
    if (expected !== actual) {
      throw new ForbiddenException(
        'No puedes sincronizar datos de otra organización',
      );
    }
  }

  private assertSyncAuthority(rol: string): void {
    const normalized = rol.trim().toUpperCase();
    if (
      !ADMIN_ROLES.has(normalized) &&
      !AUTHORITY_ROLES.has(normalized) &&
      !normalized.startsWith('AUTORIDAD_')
    ) {
      throw new ForbiddenException(
        'Solo una autoridad o administrador puede sincronizar cambios',
      );
    }
  }

  private serializePayload(payload: unknown) {
    const encoded = Buffer.from(JSON.stringify(payload ?? {}), 'utf8');
    const bytes = new Uint8Array(encoded.length);
    bytes.set(encoded);
    return bytes;
  }

  private deserializePayload(payload: Uint8Array): unknown {
    try {
      return JSON.parse(Buffer.from(payload).toString('utf8')) as unknown;
    } catch (error) {
      this.logger.error(
        `Stored sync payload is invalid: ${this.errorMessage(error)}`,
      );
      throw new InternalServerErrorException(
        'Hay un cambio almacenado con un payload inválido',
      );
    }
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }

  private assertNever(value: never): never {
    throw new BadRequestException(`Entidad no soportada: ${String(value)}`);
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
