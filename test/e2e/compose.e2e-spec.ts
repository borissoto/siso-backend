import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { createHash, randomUUID } from 'node:crypto';
import { compare } from 'bcrypt';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/database/prisma.service';

const composeDescribe =
  process.env.SISO_DOCKER_E2E === 'true' ? describe : describe.skip;

composeDescribe('SISO API with Docker Compose services', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId: string | undefined;
  let organizationId: string | undefined;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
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
    prisma = app.get(PrismaService);
  }, 60_000);

  afterAll(async () => {
    if (organizationId) {
      await prisma.organizacion.deleteMany({ where: { id: organizationId } });
    }
    if (userId) {
      await prisma.usuario.deleteMany({ where: { id: userId } });
    }
    await app?.close();
  });

  it('registers, creates an organization, syncs news, pulls on another device, and verifies its hash', async () => {
    const ci = `${Date.now()}${Math.floor(Math.random() * 1_000_000)}`;
    const password = 'correct-horse-battery-staple';
    const registration = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ ci, nombreCompleto: 'Compose E2E User', password })
      .expect(201);
    userId = registration.body.id as string;
    expect(registration.body).not.toHaveProperty('passwordHash');
    const storedUser = await prisma.usuario.findUnique({
      where: { id: userId },
      select: { passwordHash: true },
    });
    expect(storedUser).not.toBeNull();
    if (!storedUser) throw new Error('Registered user was not persisted');
    expect(storedUser.passwordHash).not.toBe(password);
    expect(await compare(password, storedUser.passwordHash)).toBe(true);

    const firstDeviceTokens = await login(ci, password);
    const organizationResponse = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${firstDeviceTokens.accessToken}`)
      .send({
        nombre: 'Compose E2E Organization',
        sigla: 'CE2E',
        tipo: 'ASOCIACION',
        departamento: 'La Paz',
        municipio: 'La Paz',
        personeriaUrl: 'https://example.test/personeria.pdf',
        estatutoUrl: 'https://example.test/estatuto.pdf',
        reglamentoUrl: 'https://example.test/reglamento.pdf',
      })
      .expect(201);
    organizationId = organizationResponse.body.id as string;

    const newsId = randomUUID();
    const operationId = randomUUID();
    const payload = {
      tipo: 'COMUNICADO',
      titulo: 'Compose E2E Asamblea',
      contenido: 'La asamblea comienza a las 10.',
      categoria: 'Institucional',
    };
    const pushed = await request(app.getHttpServer())
      .post('/api/v1/sync/changes')
      .set('Authorization', `Bearer ${firstDeviceTokens.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .set('Idempotency-Key', `compose-e2e-${randomUUID()}`)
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
    expect(pushed.body.processedOperationIds).toEqual([operationId]);
    expect(pushed.body.failedOperationIds).toEqual([]);

    const secondDeviceTokens = await login(ci, password);
    const pulled = await request(app.getHttpServer())
      .get('/api/v1/sync/changes')
      .query({
        orgId: organizationId,
        since: '1970-01-01T00:00:00.000Z',
      })
      .set('Authorization', `Bearer ${secondDeviceTokens.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .expect(200);
    expect(pulled.body.items).toContainEqual(
      expect.objectContaining({ operationId, entityId: newsId, payload }),
    );

    const downloaded = await request(app.getHttpServer())
      .get(`/api/v1/news/${newsId}`)
      .set('Authorization', `Bearer ${secondDeviceTokens.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .expect(200);
    expect(downloaded.body.hash).toBe(
      createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
    );

    const electionResponse = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${organizationId}/elections`)
      .set('Authorization', `Bearer ${firstDeviceTokens.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .send({ nombre: 'Compose offline vote election' })
      .expect(201);
    const electionId = electionResponse.body.id as string;
    await request(app.getHttpServer())
      .post(`/api/v1/elections/${electionId}/convocation`)
      .set('Authorization', `Bearer ${firstDeviceTokens.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .send({
        titulo: 'Compose election candidates',
        candidatos: ['compose-candidate'],
      })
      .expect(201);
    const tableResponse = await request(app.getHttpServer())
      .post(`/api/v1/elections/${electionId}/tables`)
      .set('Authorization', `Bearer ${firstDeviceTokens.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .send({ nombre: 'Compose vote table' })
      .expect(201);
    const votePayload = {
      mesaId: tableResponse.body.id as string,
      candidatoId: 'compose-candidate',
    };
    const voteIdempotencyKey = `compose-offline-vote-${randomUUID()}`;
    const voteSyncStartedAt = Date.now();
    const castVote = await request(app.getHttpServer())
      .post(`/api/v1/elections/${electionId}/votes`)
      .set('Authorization', `Bearer ${firstDeviceTokens.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .set('Idempotency-Key', voteIdempotencyKey)
      .send(votePayload)
      .expect(201);
    expect(Date.now() - voteSyncStartedAt).toBeLessThan(5_000);
    const replayedVote = await request(app.getHttpServer())
      .post(`/api/v1/elections/${electionId}/votes`)
      .set('Authorization', `Bearer ${firstDeviceTokens.accessToken}`)
      .set('X-Organization-Id', organizationId)
      .set('Idempotency-Key', voteIdempotencyKey)
      .send(votePayload)
      .expect(201);
    expect(replayedVote.body).toEqual(castVote.body);

    const storedVote = await prisma.votoEmision.findUnique({
      where: { id: castVote.body.id },
      select: {
        mesaId: true,
        miembroId: true,
        cifrado: true,
        reciboHash: true,
        rvvCodigo: true,
        timestamp: true,
      },
    });
    expect(storedVote).not.toBeNull();
    if (!storedVote) throw new Error('Compose offline vote was not persisted');
    const timestamp = storedVote.timestamp.toISOString();
    const expectedVoteHash = createHash('sha256')
      .update(
        `${votePayload.candidatoId}${storedVote.mesaId}${storedVote.miembroId}${timestamp}`,
      )
      .digest('hex');
    const expectedReceiptHash = createHash('sha256')
      .update(`${expectedVoteHash}${storedVote.rvvCodigo}${timestamp}`)
      .digest('hex');
    expect(storedVote.cifrado).toBe(expectedVoteHash);
    expect(storedVote.reciboHash).toBe(castVote.body.reciboHash);
    expect(storedVote.reciboHash).toBe(expectedReceiptHash);
    expect(await prisma.votoEmision.count({ where: { mesaId: votePayload.mesaId } })).toBe(1);
  });

  async function login(ci: string, password: string) {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ ci, password })
      .expect(200);
    return response.body as { accessToken: string; refreshToken: string };
  }
});
