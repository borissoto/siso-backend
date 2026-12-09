import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FastifyRequest } from 'fastify';
import { plainToInstance } from 'class-transformer';
import { PrismaService } from '../../database/prisma.service';
import { MinioService } from '../../storage/minio.service';
import { RedisService } from '../../cache/redis.service';
import { ListNewsDto } from './dto/news.dto';
import { NewsService } from './news.service';

const validBody = {
  tipo: 'COMUNICADO',
  titulo: 'Asamblea general',
  contenido: 'La asamblea se realizará el próximo sábado.',
  categoria: 'Institucional',
};

function jsonRequest(body: unknown): FastifyRequest {
  return {
    isMultipart: () => false,
    body,
  } as unknown as FastifyRequest;
}

describe('NewsService', () => {
  let service: NewsService;
  let prisma: Record<string, jest.Mock>;
  let queue: { add: jest.Mock };
  let redisClient: Record<string, jest.Mock>;

  beforeEach(() => {
    prisma = {
      create: jest.fn().mockResolvedValue({ id: 'news-1', ...validBody }),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      update: jest.fn(),
      groupBy: jest.fn(),
      upsert: jest.fn(),
      deleteMany: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
    };
    queue = { add: jest.fn().mockResolvedValue({ id: 'job-1' }) };
    redisClient = {
      hget: jest.fn().mockResolvedValue(null),
      hset: jest.fn().mockResolvedValue(1),
      hdel: jest.fn().mockResolvedValue(1),
      expire: jest.fn().mockResolvedValue(1),
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
    };
    const prismaService = {
      noticia: prisma,
      noticiaReaccion: { upsert: prisma.upsert, groupBy: prisma.groupBy },
      noticiaLectura: { createMany: jest.fn() },
      noticiaGuardada: { upsert: prisma.upsert, deleteMany: prisma.deleteMany },
      $queryRaw: prisma.$queryRaw,
      $executeRaw: prisma.$executeRaw,
    } as unknown as PrismaService;
    const minioService = {
      bucket: 'siso-files',
      client: {
        bucketExists: jest.fn(),
        makeBucket: jest.fn(),
        putObject: jest.fn(),
        presignedGetObject: jest.fn(),
        removeObject: jest.fn(),
      },
    } as unknown as MinioService;
    service = new NewsService(
      prismaService,
      minioService,
      { client: redisClient } as unknown as RedisService,
      queue as never,
      {} as ConfigService,
    );
  });

  it('creates an authorized publication, hashes it and invalidates caches', async () => {
    const result = await service.createFromRequest(
      'org-1',
      'user-1',
      { organizacionId: 'org-1', miembroId: 'member-1', rol: 'ADMIN' },
      jsonRequest(validBody),
    );

    expect(prisma.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ estado: 'PUBLICADA', hash: expect.any(String) }) }),
    );
    expect(redisClient.del).toHaveBeenCalledWith('news:feed:org-1', 'news:state');
    expect(result.notificacionEncolada).toBe(false);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('queues urgent news as send-push-notification', async () => {
    const result = await service.createFromRequest(
      'org-1',
      'user-1',
      { organizacionId: 'org-1', miembroId: 'member-1', rol: 'PRESIDENTE' },
      jsonRequest({ ...validBody, urgente: true }),
    );

    expect(queue.add).toHaveBeenCalledWith(
      'send-push-notification',
      expect.objectContaining({ organizacionId: 'org-1', noticiaId: 'news-1' }),
      expect.any(Object),
    );
    expect(result.notificacionEncolada).toBe(true);
  });

  it('does not authorize regular members to publish', async () => {
    await expect(
      service.createFromRequest(
        'org-1',
        'user-1',
        { organizacionId: 'org-1', miembroId: 'member-1', rol: 'MEMBER' },
        jsonRequest(validBody),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.create).not.toHaveBeenCalled();
  });

  it('uses the full-text search vector and organization feed cache', async () => {
    const query = plainToInstance(ListNewsDto, { organizacionId: 'org-1', q: 'asamblea', limit: 20 });

    await service.findAll(query, 'org-1');

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(redisClient.hset).toHaveBeenCalledWith(
      expect.stringMatching(/^news:feed:org-1$/),
      expect.any(String),
      expect.any(String),
    );
    expect(redisClient.expire).toHaveBeenCalledWith('news:feed:org-1', 300);
  });

  it('preserves cursor pagination when searching news', async () => {
    prisma.$queryRaw.mockResolvedValue([{ id: 'news-1' }]);
    const query = plainToInstance(ListNewsDto, {
      q: 'asamblea',
      cursor: '00000000-0000-4000-8000-000000000001',
      limit: 2,
    });

    await expect(service.search(query, 'org-1')).resolves.toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
    });
    expect(prisma.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        cursor: { id: query.cursor },
        skip: 1,
        take: 3,
      }),
    );
  });

  it('upserts a reaction for the authenticated user', async () => {
    prisma.findFirst.mockResolvedValue({ id: 'news-1' });
    prisma.upsert.mockResolvedValue({ noticiaId: 'news-1', usuarioId: 'user-1', tipo: '❤️' });

    await service.react('news-1', 'user-1', 'org-1', { tipo: '❤️' });

    expect(prisma.upsert).toHaveBeenCalledWith({
      where: { noticiaId_usuarioId: { noticiaId: 'news-1', usuarioId: 'user-1' } },
      create: { noticiaId: 'news-1', usuarioId: 'user-1', tipo: '❤️' },
      update: { tipo: '❤️' },
    });
  });

  it('inserts read-batch records using the conflict-safe raw insert', async () => {
    prisma.findMany.mockResolvedValue([{ id: 'news-1' }, { id: 'news-2' }]);

    const result = await service.readBatch(
      { noticiaIds: ['news-1', 'news-2', 'news-1'] },
      'user-1',
      'org-1',
    );

    expect(result).toEqual({ inserted: 0 });
    expect(prisma.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: { in: ['news-1', 'news-2'] } }) }),
    );
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });
});
