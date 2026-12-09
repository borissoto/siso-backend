import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { AuthModule } from '../../src/modules/auth/auth.module';
import { JwtAuthGuard } from '../../src/common/guards/jwt-auth.guard';
import { TenantGuard } from '../../src/common/guards/tenant.guard';
import { IdempotencyInterceptor } from '../../src/common/interceptors/request-idempotency.interceptor';
import { PrismaService } from '../../src/database/prisma.service';
import { RedisService } from '../../src/cache/redis.service';
import { MinioService } from '../../src/storage/minio.service';
import { PrismaModule } from '../../src/database/prisma.module';
import { OrganizationsController } from '../../src/modules/organizations/organizations.controller';
import { OrganizationsService } from '../../src/modules/organizations/organizations.service';
import { NewsController, OrganizationNewsController } from '../../src/modules/news/news.controller';
import { NewsService } from '../../src/modules/news/news.service';
import { SyncController } from '../../src/modules/sync/sync.controller';
import { SyncService } from '../../src/modules/sync/sync.service';
import {
  ElectionsController,
  OrganizationElectionsController,
} from '../../src/modules/elections/elections.controller';
import { ElectionsService } from '../../src/modules/elections/elections.service';
import { getQueueToken } from '@nestjs/bullmq';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { createHash, randomUUID } from 'node:crypto';
import { compare } from 'bcrypt';
import request from 'supertest';

const TEST_JWT_SECRET = 'e2e-test-jwt-secret-at-least-thirty-two-bytes';

describe('SISO app end-to-end flow', () => {
  let app: INestApplication;
  let database: ReturnType<typeof createInMemoryDatabase>;

  beforeAll(async () => {
    database = createInMemoryDatabase();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          ignoreEnvVars: true,
          load: [() => ({ JWT_SECRET: TEST_JWT_SECRET, JWT_EXPIRES_IN: '15m' })],
        }),
        PrismaModule,
        AuthModule,
      ],
      controllers: [
        OrganizationsController,
        OrganizationElectionsController,
        ElectionsController,
        OrganizationNewsController,
        NewsController,
        SyncController,
      ],
      providers: [
        OrganizationsService,
        ElectionsService,
        NewsService,
        SyncService,
        IdempotencyInterceptor,
        { provide: RedisService, useValue: database.redis },
        { provide: MinioService, useValue: database.minio },
        { provide: getQueueToken('push-notification'), useValue: { add: jest.fn() } },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: TenantGuard },
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(database.prisma)
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    app.setGlobalPrefix('api');
    app.enableVersioning({
      type: VersioningType.URI,
      defaultVersion: '1',
    });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('registers, creates an organization, syncs news, pulls on another device, and verifies its hash', async () => {
    const ci = `${Date.now()}${Math.floor(Math.random() * 10)}`.slice(-12);
    const password = 'correct-horse-battery-staple';
    const registration = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ ci, nombreCompleto: 'E2E User', password })
      .expect(201);
    expect(registration.body).toMatchObject({
      ci,
      nombreCompleto: 'E2E User',
      estado: 'ACTIVO',
    });
    expect(registration.body).not.toHaveProperty('passwordHash');
    const storedUser = database.users.get(registration.body.id);
    expect(storedUser).toBeDefined();
    if (!storedUser) throw new Error('Registered user was not persisted');
    expect(storedUser.passwordHash).not.toBe(password);
    expect(await compare(password, storedUser.passwordHash)).toBe(true);

    const firstDeviceLogin = await login(ci, password);
    const organizationResponse = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${firstDeviceLogin.accessToken}`)
      .send({
        nombre: 'E2E Organization',
        sigla: 'E2E',
        tipo: 'ASOCIACION',
        departamento: 'La Paz',
        municipio: 'La Paz',
        personeriaUrl: 'https://example.test/personeria.pdf',
        estatutoUrl: 'https://example.test/estatuto.pdf',
        reglamentoUrl: 'https://example.test/reglamento.pdf',
      })
      .expect(201);
    const organizationId = organizationResponse.body.id as string;
    expect(database.members.size).toBe(1);

    const rootLevel = [...database.levels.values()].find(
      (level) => level.organizacionId === organizationId,
    );
    if (!rootLevel) throw new Error('Organization root level was not created');
    const childLevel = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${organizationId}/levels`)
      .set('Authorization', `Bearer ${firstDeviceLogin.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .send({
        padreId: rootLevel.id,
        nombreLocal: 'E2E Committee',
        tipo: 'COMITE',
      })
      .expect(201);
    expect(childLevel.body).toMatchObject({
      nombreLocal: 'E2E Committee',
      tipo: 'COMITE',
      padreId: rootLevel.id,
      orden: rootLevel.orden + 1,
    });

    const newsId = randomUUID();
    const operationId = randomUUID();
    const payload = {
      tipo: 'COMUNICADO',
      titulo: 'E2E Asamblea',
      contenido: 'La asamblea comienza a las 10.',
      categoria: 'Institucional',
    };
    const syncResponse = await request(app.getHttpServer())
      .post('/api/v1/sync/changes')
      .set('Authorization', `Bearer ${firstDeviceLogin.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .set('Idempotency-Key', `e2e-${randomUUID()}`)
      .send({
        organizacionId: organizationId,
        lastSyncTimestamp: '1970-01-01T00:00:00.000Z',
        changes: [
          {
            operationId,
            entityType: 'NOTICIA',
            entityId: newsId,
            operation: 'CREATE',
            payload,
          },
        ],
      })
      .expect(200);
    expect(syncResponse.body.processedOperationIds).toEqual([operationId]);
    expect(syncResponse.body.failedOperationIds).toEqual([]);

    const secondDeviceLogin = await login(ci, password);
    const pulled = await request(app.getHttpServer())
      .get('/api/v1/sync/changes')
      .query({
        orgId: organizationId,
        since: '1970-01-01T00:00:00.000Z',
      })
      .set('Authorization', `Bearer ${secondDeviceLogin.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .expect(200);
    expect(pulled.body.items).toHaveLength(1);
    expect(pulled.body.items[0]).toMatchObject({
      operationId,
      entityType: 'NOTICIA',
      entityId: newsId,
      payload,
    });

    const news = await request(app.getHttpServer())
      .get(`/api/v1/news/${newsId}`)
      .set('Authorization', `Bearer ${secondDeviceLogin.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .expect(200);
    const expectedHash = createHash('sha256')
      .update(JSON.stringify(payload))
      .digest('hex');
    expect(news.body.hash).toBe(expectedHash);
    expect(database.news.get(newsId)?.hash).toBe(expectedHash);

    const election = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${organizationId}/elections`)
      .set('Authorization', `Bearer ${firstDeviceLogin.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .send({ nombre: 'Offline vote E2E' })
      .expect(201);
    const electionId = election.body.id as string;
    await request(app.getHttpServer())
      .post(`/api/v1/elections/${electionId}/convocation`)
      .set('Authorization', `Bearer ${firstDeviceLogin.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .send({ titulo: 'E2E candidates', candidatos: ['candidate-1'] })
      .expect(201);
    const table = await request(app.getHttpServer())
      .post(`/api/v1/elections/${electionId}/tables`)
      .set('Authorization', `Bearer ${firstDeviceLogin.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .send({ nombre: 'E2E table' })
      .expect(201);

    const votePayload = {
      mesaId: table.body.id as string,
      candidatoId: 'candidate-1',
    };
    const idempotencyKey = `offline-vote-${randomUUID()}`;
    const syncStartedAt = Date.now();
    const vote = await request(app.getHttpServer())
      .post(`/api/v1/elections/${electionId}/votes`)
      .set('Authorization', `Bearer ${firstDeviceLogin.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .set('Idempotency-Key', idempotencyKey)
      .send(votePayload)
      .expect(201);
    expect(Date.now() - syncStartedAt).toBeLessThan(5_000);
    expect(vote.body).toMatchObject({
      id: expect.any(String),
      rvvCodigo: expect.stringMatching(/^\d{6}$/),
      reciboHash: expect.any(String),
    });

    const replay = await request(app.getHttpServer())
      .post(`/api/v1/elections/${electionId}/votes`)
      .set('Authorization', `Bearer ${firstDeviceLogin.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .set('Idempotency-Key', idempotencyKey)
      .send(votePayload)
      .expect(201);
    expect(replay.body).toEqual(vote.body);

    const storedVote = database.votes.get(vote.body.id);
    expect(storedVote).toBeDefined();
    if (!storedVote) throw new Error('Offline vote was not persisted');
    const timestamp = new Date(vote.body.timestamp).toISOString();
    const member = [...database.members.values()].find(
      (row) => row.usuarioId === registration.body.id,
    );
    if (!member) throw new Error('Registered user was not enrolled in the organization');
    const memberId = member.id as string;
    const expectedVoteHash = createHash('sha256')
      .update(`${votePayload.candidatoId}${votePayload.mesaId}${memberId}${timestamp}`)
      .digest('hex');
    const expectedReceiptHash = createHash('sha256')
      .update(`${expectedVoteHash}${vote.body.rvvCodigo}${timestamp}`)
      .digest('hex');
    expect(storedVote.cifrado).toBe(expectedVoteHash);
    expect(storedVote.reciboHash).toBe(vote.body.reciboHash);
    expect(storedVote.reciboHash).toBe(expectedReceiptHash);
    expect(database.votes.size).toBe(1);
  });

  async function login(ci: string, password: string) {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ ci, password })
      .expect(200);
    expect(response.body.accessToken).toEqual(expect.any(String));
    expect(response.body.refreshToken).toEqual(expect.any(String));
    return response.body as { accessToken: string; refreshToken: string };
  }
});

function createInMemoryDatabase() {
  type Row = Record<string, any>;
  const users = new Map<string, Row>();
  const refreshTokens = new Map<string, Row>();
  const organizations = new Map<string, Row>();
  const levels = new Map<string, Row>();
  const members = new Map<string, Row>();
  const news = new Map<string, Row>();
  const elections = new Map<string, Row>();
  const convocations = new Map<string, Row>();
  const tables = new Map<string, Row>();
  const votes = new Map<string, Row>();
  const syncQueue: Row[] = [];
  const values = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();

  const prisma: Row = {
    usuario: {
      create: async ({ data, select }: Row) => {
        const row = {
          ...data,
          id: randomUUID(),
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        users.set(row.id, row);
        if (!select) return row;
        return Object.fromEntries(
          Object.entries(select)
            .filter(([, selected]) => selected)
            .map(([field]) => [field, row[field]]),
        );
      },
      findUnique: async ({ where }: Row) =>
        [...users.values()].find((user) =>
          where.ci ? user.ci === where.ci : user.id === where.id,
        ) ?? null,
    },
    refreshToken: {
      create: async ({ data }: Row) => {
        const row = { ...data, id: randomUUID(), createdAt: new Date() };
        refreshTokens.set(row.id, row);
        return row;
      },
      findUnique: async ({ where, include }: Row) => {
        const row = [...refreshTokens.values()].find(
          (token) => token.token === where.token,
        );
        if (!row) return null;
        return include?.usuario
          ? { ...row, usuario: users.get(row.usuarioId) }
          : row;
      },
      deleteMany: async ({ where }: Row) => {
        const row = refreshTokens.get(where.id);
        if (
          !row ||
          row.token !== where.token ||
          row.expiresAt <= where.expiresAt.gt
        ) {
          return { count: 0 };
        }
        refreshTokens.delete(row.id);
        return { count: 1 };
      },
    },
    organizacion: {
      create: async ({ data }: Row) => {
        const now = new Date();
        const row = {
          ...data,
          id: randomUUID(),
          createdAt: now,
          updatedAt: now,
        };
        organizations.set(row.id, row);
        return row;
      },
      findUnique: async ({ where }: Row) => organizations.get(where.id) ?? null,
    },
    nivel: {
      create: async ({ data }: Row) => {
        const row = { ...data, id: randomUUID() };
        levels.set(row.id, row);
        return row;
      },
      findFirst: async ({ where }: Row) =>
        [...levels.values()].find(
          (level) =>
            level.id === where.id &&
            level.organizacionId === where.organizacionId,
        ) ?? null,
    },
    miembro: {
      create: async ({ data }: Row) => {
        const row = {
          ...data,
          id: randomUUID(),
          estadoVida: 'ACTIVO',
          createdAt: new Date(),
        };
        members.set(row.id, row);
        return row;
      },
      findFirst: async ({ where }: Row) =>
        [...members.values()].find(
          (member) =>
            (!where.id || member.id === where.id) &&
            (!where.usuarioId || member.usuarioId === where.usuarioId) &&
            (!where.organizacionId || member.organizacionId === where.organizacionId) &&
            (!where.estadoVida || member.estadoVida === where.estadoVida),
        ) ?? null,
    },
    procesoElectoral: {
      create: async ({ data }: Row) => {
        const row = { ...data, id: randomUUID(), createdAt: new Date() };
        elections.set(row.id, row);
        return row;
      },
      findFirst: async ({ where }: Row) =>
        [...elections.values()].find(
          (election) =>
            election.id === where.id &&
            election.organizacionId === where.organizacionId,
        ) ?? null,
      update: async ({ where, data }: Row) => {
        const row = elections.get(where.id);
        if (!row) throw new Error('Election not found in test database');
        Object.assign(row, data);
        return row;
      },
    },
    convocatoria: {
      create: async ({ data }: Row) => {
        const row = { ...data, id: randomUUID(), createdAt: new Date() };
        convocations.set(row.id, row);
        return row;
      },
      findFirst: async ({ where }: Row) =>
        [...convocations.values()].find(
          (convocation) =>
            convocation.procesoElectoralId === where.procesoElectoralId &&
            convocation.organizacionId === where.organizacionId,
        ) ?? null,
    },
    mesa: {
      create: async ({ data }: Row) => {
        const row = { ...data, id: randomUUID(), createdAt: new Date() };
        tables.set(row.id, row);
        return row;
      },
      findFirst: async ({ where }: Row) =>
        [...tables.values()].find(
          (table) =>
            table.id === where.id &&
            table.procesoElectoralId === where.procesoElectoralId &&
            table.organizacionId === where.organizacionId,
        ) ?? null,
    },
    votoEmision: {
      findFirst: async ({ where }: Row) =>
        [...votes.values()].find(
          (vote) => vote.mesaId === where.mesaId && vote.miembroId === where.miembroId,
        ) ?? null,
      create: async ({ data, select }: Row) => {
        const row = { ...data, id: randomUUID(), createdAt: new Date() };
        votes.set(row.id, row);
        if (!select) return row;
        return Object.fromEntries(
          Object.entries(select)
            .filter(([, selected]) => selected)
            .map(([field]) => [field, row[field]]),
        );
      },
    },
    noticia: {
      create: async ({ data }: Row) => {
        const row = {
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
          autor: {
            id: data.autorId,
            nombreCompleto: users.get(data.autorId)?.nombreCompleto,
          },
        };
        news.set(row.id, row);
        return row;
      },
      findFirst: async ({ where }: Row) => {
        const row = news.get(where.id);
        if (!row || row.estado === 'ARCHIVADA') return null;
        if (where.estado === 'PUBLICADA' && row.estado !== 'PUBLICADA') {
          return null;
        }
        return row;
      },
    },
    syncQueue: {
      findUnique: async ({ where }: Row) =>
        syncQueue.find((row) => row.operationId === where.operationId) ?? null,
      findFirst: async ({ where }: Row) =>
        syncQueue.find(
          (row) =>
            row.id === where.id &&
            row.organizacionId === where.organizacionId &&
            row.estado === where.estado,
        ) ?? null,
      findMany: async ({ where, take }: Row) =>
        syncQueue
          .filter(
            (row) =>
              row.organizacionId === where.organizacionId &&
              row.estado === where.estado &&
              row.createdAt >= where.createdAt.gte,
          )
          .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime())
          .slice(0, take),
      create: async ({ data }: Row) => {
        const row = {
          ...data,
          id: randomUUID(),
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        syncQueue.push(row);
        return row;
      },
    },
  };
  prisma.$transaction = (callback: (tx: Row) => Promise<unknown>) =>
    callback(prisma);

  const redisClient = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string, ...options: string[]) => {
      if (options.includes('NX') && values.has(key)) return null;
      values.set(key, value);
      return 'OK';
    },
    hget: async (key: string, field: string) => hashes.get(key)?.get(field) ?? null,
    hset: async (key: string, field: string, value: string) => {
      const current = hashes.get(key) ?? new Map<string, string>();
      const existed = current.has(field);
      current.set(field, value);
      hashes.set(key, current);
      return existed ? 0 : 1;
    },
    expire: async () => 1,
    del: async (...keys: string[]) => {
      keys.forEach((key) => values.delete(key));
      return keys.length;
    },
    hdel: async (key: string, field: string) => {
      return hashes.get(key)?.delete(field) ? 1 : 0;
    },
    eval: async (_script: string, _keyCount: number, key: string, token: string) => {
      if (values.get(key) === token) values.delete(key);
      return 1;
    },
  };

  return {
    prisma: prisma as PrismaService,
    redis: { client: redisClient } as unknown as RedisService,
    minio: {
      bucket: 'e2e-media',
      client: {
        bucketExists: jest.fn().mockResolvedValue(true),
        makeBucket: jest.fn(),
        putObject: jest.fn(),
        presignedGetObject: jest.fn(),
        removeObject: jest.fn(),
      },
    } as unknown as MinioService,
    members,
    levels,
    news,
    votes,
    users,
  };
}
