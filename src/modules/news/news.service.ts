import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { FastifyRequest } from 'fastify';
import { Readable } from 'node:stream';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createHash, randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { PrismaService } from '../../database/prisma.service';
import { MinioService } from '../../storage/minio.service';
import { RedisService } from '../../cache/redis.service';
import {
  CreateNewsDto,
  ListNewsDto,
  NewsReactionDto,
  ReadBatchDto,
  UpdateNewsDto,
} from './dto/news.dto';

interface NewsTenant {
  organizacionId: string;
  miembroId: string;
  rol: string;
}

interface MultipartField {
  type: 'field';
  fieldname: string;
  value: unknown;
}

interface MultipartFile {
  type: 'file';
  fieldname: string;
  filename: string;
  mimetype: string;
  file: Readable & { truncated?: boolean };
}

type MultipartPart = MultipartField | MultipartFile;
type MediaField = 'audioUrl' | 'fotoUrl' | 'videoUrl';

interface UploadedMedia {
  field: MediaField;
  objectName: string;
  url: string;
}

const MEDIA_FIELDS = new Set<MediaField>(['audioUrl', 'fotoUrl', 'videoUrl']);
const CACHE_TTL_SECONDS = 5 * 60;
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
export class NewsService {
  private readonly logger = new Logger(NewsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly minio: MinioService,
    private readonly redis: RedisService,
    @InjectQueue('push-notification') private readonly pushQueue: Queue,
    private readonly config: ConfigService,
  ) {}

  async createFromRequest(
    organizacionId: string,
    autorId: string,
    tenant: NewsTenant,
    request: FastifyRequest,
  ) {
    this.assertSameOrganization(organizacionId, tenant.organizacionId);
    this.assertAuthority(tenant.rol);

    const parsedRequest = await this.parseCreateRequest(request);
    const uploaded: UploadedMedia[] = [];
    try {
      for (const { field, file } of parsedRequest.files) {
        uploaded.push(await this.uploadMedia(field, file));
      }

      const fechaPublicacion = new Date();
      const media = Object.fromEntries(uploaded.map(({ field, url }) => [field, url])) as Partial<
        Record<MediaField, string>
      >;
      const hash = this.hash(
        JSON.stringify({
          organizacionId,
          autorId,
          ...parsedRequest.input,
          media,
          fechaPublicacion: fechaPublicacion.toISOString(),
        }),
      );
      const noticia = await this.prisma.noticia.create({
        data: {
          organizacionId,
          autorId,
          tipo: parsedRequest.input.tipo.trim(),
          titulo: parsedRequest.input.titulo.trim(),
          contenido: parsedRequest.input.contenido,
          categoria: parsedRequest.input.categoria.trim(),
          audioUrl: media.audioUrl,
          fotoUrl: media.fotoUrl,
          videoUrl: media.videoUrl,
          estado: 'PUBLICADA',
          fechaPublicacion,
          hash,
        },
      });

      await this.invalidateCaches(organizacionId);
      let notificacionEncolada = false;
      if (parsedRequest.input.urgente) {
        try {
          await this.pushQueue.add(
            'send-push-notification',
            {
              organizacionId,
              noticiaId: noticia.id,
              titulo: noticia.titulo,
              contenido: noticia.contenido,
              tipo: noticia.tipo,
            },
            { removeOnComplete: 1000, removeOnFail: 5000 },
          );
          notificacionEncolada = true;
        } catch (error) {
          this.logger.error(`Could not enqueue urgent news notification: ${this.errorMessage(error)}`);
        }
      }
      return { noticia, notificacionEncolada };
    } catch (error) {
      await Promise.all(
        uploaded.map(({ objectName }) =>
          this.minio.client.removeObject(this.minio.bucket, objectName).catch(() => undefined),
        ),
      );
      throw error;
    }
  }

  async findAll(query: ListNewsDto, tenantOrganizacionId: string) {
    if (query.organizacionId && query.organizacionId !== tenantOrganizacionId) {
      throw new ForbiddenException('No puedes consultar noticias de otra organización');
    }
    const organizacionId = query.organizacionId ?? tenantOrganizacionId;
    const cacheKey = `news:feed:${organizacionId}`;
    const queryFingerprint = this.hash(JSON.stringify(query));
    const cached = await this.redis.client.hget(cacheKey, queryFingerprint).catch(() => null);
    if (cached) {
      try {
        return JSON.parse(cached) as Awaited<ReturnType<NewsService['queryFeed']>>;
      } catch {
        await this.redis.client.hdel(cacheKey, queryFingerprint).catch(() => undefined);
      }
    }

    const result = await this.queryFeed(query, organizacionId);
    await this.redis.client
      .hset(cacheKey, queryFingerprint, JSON.stringify(result))
      .then(() => this.redis.client.expire(cacheKey, CACHE_TTL_SECONDS))
      .catch((error: unknown) => this.logger.warn(`News feed cache unavailable: ${this.errorMessage(error)}`));
    await this.cacheNewsState(result.items);
    return result;
  }

  async search(query: ListNewsDto, tenantOrganizacionId: string) {
    if (!query.q?.trim()) throw new BadRequestException('q es obligatorio');
    return this.findAll(
      { ...query, q: query.q.trim() },
      tenantOrganizacionId,
    );
  }

  async findOne(id: string, organizacionId: string) {
    const state = await this.getCachedState(id);
    if (state === 'ARCHIVADA') throw new NotFoundException('Noticia no encontrada');
    const noticia = await this.prisma.noticia.findFirst({
      where: {
        id,
        estado: { not: 'ARCHIVADA' },
        OR: [{ organizacionId }, { organizacionId: null }],
      },
      include: { autor: { select: { id: true, nombreCompleto: true } } },
    });
    if (!noticia) throw new NotFoundException('Noticia no encontrada');
    await this.cacheNewsState([noticia]);
    return noticia;
  }

  async update(id: string, input: UpdateNewsDto, actorId: string, tenant: NewsTenant) {
    if (Object.keys(input).length === 0) {
      throw new BadRequestException('Debe proporcionar al menos un campo para actualizar');
    }
    const noticia = await this.findEditableNews(id, tenant.organizacionId);
    this.assertAuthorOrAdmin(noticia.autorId, actorId, tenant.rol);
    const data: Prisma.NoticiaUpdateInput = {
      hash: this.hash(JSON.stringify({ previousHash: noticia.hash, input, updatedAt: new Date().toISOString() })),
    };
    if (input.tipo !== undefined) data.tipo = input.tipo.trim();
    if (input.titulo !== undefined) data.titulo = input.titulo.trim();
    if (input.contenido !== undefined) data.contenido = input.contenido;
    if (input.categoria !== undefined) data.categoria = input.categoria.trim();

    const updated = await this.prisma.noticia.update({ where: { id }, data });
    await this.invalidateCaches(tenant.organizacionId);
    return updated;
  }

  async archive(id: string, actorId: string, tenant: NewsTenant) {
    const noticia = await this.findEditableNews(id, tenant.organizacionId);
    this.assertAuthorOrAdmin(noticia.autorId, actorId, tenant.rol);
    const archived = await this.prisma.noticia.update({
      where: { id },
      data: {
        estado: 'ARCHIVADA',
        hash: this.hash(JSON.stringify({ previousHash: noticia.hash, estado: 'ARCHIVADA', at: new Date().toISOString() })),
      },
    });
    await this.invalidateCaches(tenant.organizacionId);
    return archived;
  }

  async react(id: string, usuarioId: string, organizacionId: string, input: NewsReactionDto) {
    await this.assertVisibleNews(id, organizacionId);
    return this.prisma.noticiaReaccion.upsert({
      where: { noticiaId_usuarioId: { noticiaId: id, usuarioId } },
      create: { noticiaId: id, usuarioId, tipo: input.tipo },
      update: { tipo: input.tipo },
    });
  }

  async getReactions(id: string, organizacionId: string) {
    await this.assertVisibleNews(id, organizacionId);
    const grouped = await this.prisma.noticiaReaccion.groupBy({
      by: ['tipo'],
      where: { noticiaId: id },
      _count: { _all: true },
    });
    const counts: Record<'👍' | '❤️' | '👎', number> = { '👍': 0, '❤️': 0, '👎': 0 };
    for (const result of grouped) {
      if (result.tipo in counts) counts[result.tipo as keyof typeof counts] = result._count._all;
    }
    return counts;
  }

  async readBatch(input: ReadBatchDto, usuarioId: string, organizacionId: string) {
    const ids = [...new Set(input.noticiaIds)];
    if (ids.length > 500) throw new BadRequestException('El lote no puede superar 500 noticias');
    const visibleNews = await this.prisma.noticia.findMany({
      where: {
        id: { in: ids },
        estado: 'PUBLICADA',
        OR: [{ organizacionId }, { organizacionId: null }],
      },
      select: { id: true },
    });
    if (visibleNews.length === 0) return { inserted: 0 };
    const values = Prisma.join(visibleNews.map(({ id }) => Prisma.sql`(${id})`));
    const inserted = await this.prisma.$executeRaw(Prisma.sql`
      INSERT INTO "NoticiaLectura" ("id", "noticiaId", "usuarioId", "leidaEn", "createdAt", "updatedAt")
      SELECT gen_random_uuid()::text, incoming."id", ${usuarioId}, NOW(), NOW(), NOW()
      FROM (VALUES ${values}) AS incoming("id")
      ON CONFLICT ("noticiaId", "usuarioId") DO NOTHING
    `);
    return { inserted };
  }

  async save(id: string, usuarioId: string, organizacionId: string) {
    await this.assertVisibleNews(id, organizacionId);
    return this.prisma.noticiaGuardada.upsert({
      where: { noticiaId_usuarioId: { noticiaId: id, usuarioId } },
      create: { noticiaId: id, usuarioId },
      update: {},
    });
  }

  async unsave(id: string, usuarioId: string, organizacionId: string) {
    await this.assertVisibleNews(id, organizacionId);
    const result = await this.prisma.noticiaGuardada.deleteMany({ where: { noticiaId: id, usuarioId } });
    return { deleted: result.count > 0 };
  }

  private async queryFeed(query: ListNewsDto, organizacionId: string) {
    const matchingIds = query.q ? await this.searchIds(query.q, organizacionId) : undefined;
    if (matchingIds && matchingIds.length === 0) {
      return { items: [], nextCursor: null, hasMore: false };
    }
    const items = await this.prisma.noticia.findMany({
      where: {
        estado: 'PUBLICADA',
        OR: [{ organizacionId }, { organizacionId: null }],
        ...(query.tipo ? { tipo: query.tipo } : {}),
        ...(query.categoria ? { categoria: query.categoria } : {}),
        ...(matchingIds ? { id: { in: matchingIds } } : {}),
      },
      orderBy: [{ fechaPublicacion: 'desc' }, { id: 'desc' }],
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      take: query.limit + 1,
      include: { autor: { select: { id: true, nombreCompleto: true } } },
    });
    const hasMore = items.length > query.limit;
    const page = items.slice(0, query.limit);
    return {
      items: page,
      nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null,
      hasMore,
    };
  }

  private async searchIds(query: string, organizacionId: string): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id"
      FROM "Noticia"
      WHERE "estado" = 'PUBLICADA'
        AND ("organizacionId" = ${organizacionId} OR "organizacionId" IS NULL)
        AND "searchVector" @@ websearch_to_tsquery('spanish', ${query})
      ORDER BY "fechaPublicacion" DESC
      LIMIT 500
    `);
    return rows.map(({ id }) => id);
  }

  private async parseCreateRequest(request: FastifyRequest): Promise<{
    input: CreateNewsDto;
    files: Array<{ field: MediaField; file: MultipartFile }>;
  }> {
    const fields: Record<string, unknown> = {};
    const files: Array<{ field: MediaField; file: MultipartFile }> = [];
    if (request.isMultipart()) {
      for await (const part of request.parts() as unknown as AsyncIterable<MultipartPart>) {
        if (part.type === 'field') {
          fields[part.fieldname] = part.value;
          continue;
        }
        if (!MEDIA_FIELDS.has(part.fieldname as MediaField)) {
          part.file.resume();
          throw new BadRequestException('Los campos de archivo permitidos son audioUrl, fotoUrl y videoUrl');
        }
        if (files.some(({ field }) => field === part.fieldname)) {
          part.file.resume();
          throw new BadRequestException(`Solo se permite un archivo para ${part.fieldname}`);
        }
        files.push({ field: part.fieldname as MediaField, file: part });
      }
    } else {
      const body = request.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new BadRequestException('Se requiere un cuerpo JSON o multipart');
      }
      Object.assign(fields, body);
    }

    if (fields.urgente === 'true') fields.urgente = true;
    else if (fields.urgente === 'false') fields.urgente = false;

    const input = plainToInstance(CreateNewsDto, fields);
    const errors = await validate(input, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length) {
      throw new BadRequestException(errors.flatMap((error) => Object.values(error.constraints ?? {})));
    }
    return { input, files };
  }

  private async uploadMedia(field: MediaField, part: MultipartFile): Promise<UploadedMedia> {
    if (part.file.truncated) {
      part.file.resume();
      throw new BadRequestException('El archivo superó el límite permitido');
    }
    const extension = extname(part.filename).toLowerCase();
    const safeExtension = /^\.[a-z0-9]{1,10}$/.test(extension) ? extension : '';
    const objectName = `news/${randomUUID()}${safeExtension}`;
    const contentType = part.mimetype || 'application/octet-stream';
    if (!(await this.minio.client.bucketExists(this.minio.bucket))) {
      try {
        await this.minio.client.makeBucket(this.minio.bucket);
      } catch (error) {
        if (!(await this.minio.client.bucketExists(this.minio.bucket))) throw error;
      }
    }
    await this.minio.client.putObject(
      this.minio.bucket,
      objectName,
      part.file,
      undefined,
      { 'Content-Type': contentType },
    );
    const url = await this.minio.client.presignedGetObject(this.minio.bucket, objectName, 7 * 24 * 60 * 60);
    return { field, objectName, url };
  }

  private async findEditableNews(id: string, organizacionId: string) {
    const noticia = await this.prisma.noticia.findFirst({
      where: { id, organizacionId, estado: { not: 'ARCHIVADA' } },
      select: { id: true, autorId: true, hash: true },
    });
    if (!noticia) throw new NotFoundException('Noticia no encontrada');
    return noticia;
  }

  private async assertVisibleNews(id: string, organizacionId: string): Promise<void> {
    const noticia = await this.prisma.noticia.findFirst({
      where: {
        id,
        estado: 'PUBLICADA',
        OR: [{ organizacionId }, { organizacionId: null }],
      },
      select: { id: true },
    });
    if (!noticia) throw new NotFoundException('Noticia no encontrada');
  }

  private assertSameOrganization(expected: string, actual: string): void {
    if (expected !== actual) throw new ForbiddenException('La organización de la ruta no coincide con el tenant');
  }

  private assertAuthority(role: string): void {
    const normalized = role.trim().toUpperCase();
    if (
      !ADMIN_ROLES.has(normalized) &&
      !AUTHORITY_ROLES.has(normalized) &&
      !normalized.startsWith('AUTORIDAD_')
    ) {
      throw new ForbiddenException('Solo una autoridad o administrador puede publicar noticias');
    }
  }

  private assertAuthorOrAdmin(autorId: string, actorId: string, role: string): void {
    if (autorId !== actorId && !ADMIN_ROLES.has(role.trim().toUpperCase())) {
      throw new ForbiddenException('Solo el autor o un administrador puede modificar esta noticia');
    }
  }

  private async invalidateCaches(organizacionId: string): Promise<void> {
    await this.redis.client
      .del(`news:feed:${organizacionId}`, 'news:state')
      .catch((error: unknown) => this.logger.warn(`Could not invalidate news cache: ${this.errorMessage(error)}`));
  }

  private async cacheNewsState(news: Array<{ id: string; estado: string }>): Promise<void> {
    if (!news.length) return;
    try {
      const current = await this.redis.client.get('news:state');
      const states = current ? (JSON.parse(current) as Record<string, string>) : {};
      for (const item of news) states[item.id] = item.estado;
      await this.redis.client.set('news:state', JSON.stringify(states), 'EX', CACHE_TTL_SECONDS);
    } catch (error) {
      this.logger.warn(`News state cache unavailable: ${this.errorMessage(error)}`);
    }
  }

  private async getCachedState(id: string): Promise<string | undefined> {
    try {
      const current = await this.redis.client.get('news:state');
      if (!current) return undefined;
      const states = JSON.parse(current) as Record<string, string>;
      return states[id];
    } catch (error) {
      this.logger.warn(`News state cache unavailable: ${this.errorMessage(error)}`);
      return undefined;
    }
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
