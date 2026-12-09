import { ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { DeltaSyncRequestDto } from './dto/sync.dto';
import { SyncService } from './sync.service';

describe('SyncService', () => {
  const organizationId = '00000000-0000-4000-8000-000000000001';
  const transaction = {
    syncQueue: { findUnique: jest.fn(), create: jest.fn() },
    anuncio: {
      create: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    documento: {
      create: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    noticia: {
      create: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    nivel: { findFirst: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn(),
    syncQueue: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
  };
  let service: SyncService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
    );
    transaction.syncQueue.findUnique.mockResolvedValue(null);
    transaction.syncQueue.create.mockResolvedValue({});
    transaction.anuncio.create.mockResolvedValue({});
    prisma.syncQueue.create.mockResolvedValue({});
    prisma.syncQueue.findMany.mockResolvedValue([]);
    service = new SyncService(prisma as unknown as PrismaService);
  });

  it('does not reapply an operation already recorded for the organization', async () => {
    transaction.syncQueue.findUnique.mockResolvedValue({
      organizacionId: organizationId,
      estado: 'PROCESSED',
    });

    const result = await service.applyChanges(
      {
        organizacionId: organizationId,
        lastSyncTimestamp: '2026-01-01T00:00:00.000Z',
        changes: [
          {
            operationId: 'operation-1',
            entityType: 'ANUNCIO',
            entityId: 'announcement-1',
            operation: 'CREATE',
            payload: { titulo: 'Aviso', contenido: 'Texto' },
          },
        ],
      } as DeltaSyncRequestDto,
      organizationId,
      'user-1',
      'ADMIN',
    );

    expect(result.processedOperationIds).toEqual(['operation-1']);
    expect(transaction.anuncio.create).not.toHaveBeenCalled();
    expect(transaction.syncQueue.create).not.toHaveBeenCalled();
  });

  it('records a failed operation and continues processing the rest of the batch', async () => {
    const result = await service.applyChanges(
      {
        organizacionId: organizationId,
        lastSyncTimestamp: '2026-01-01T00:00:00.000Z',
        changes: [
          {
            operationId: 'operation-failed',
            entityType: 'ANUNCIO',
            entityId: 'announcement-1',
            operation: 'CREATE',
            payload: { contenido: 'Falta el título' },
          },
          {
            operationId: 'operation-success',
            entityType: 'ANUNCIO',
            entityId: 'announcement-2',
            operation: 'CREATE',
            payload: { titulo: 'Aviso', contenido: 'Texto' },
          },
        ],
      } as DeltaSyncRequestDto,
      organizationId,
      'user-1',
      'ADMIN',
    );

    expect(result.failedOperationIds).toEqual(['operation-failed']);
    expect(result.processedOperationIds).toEqual(['operation-success']);
    expect(prisma.syncQueue.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          operationId: 'operation-failed',
          estado: 'FAILED',
        }),
      }),
    );
    expect(transaction.anuncio.create).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('rejects a request for an organization other than the authenticated tenant', async () => {
    await expect(
      service.getChanges(
        '00000000-0000-4000-8000-000000000002',
        '2026-01-01T00:00:00.000Z',
        undefined,
        organizationId,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.syncQueue.findMany).not.toHaveBeenCalled();
  });

  it('returns sync changes as a cursor-based page', async () => {
    prisma.syncQueue.findMany.mockResolvedValue([
      {
        id: 'cursor-1',
        operationId: 'operation-1',
        entityType: 'ANUNCIO',
        entityId: 'announcement-1',
        operation: 'CREATE',
        payload: Buffer.from('{"titulo":"Aviso"}'),
        createdAt: new Date('2026-01-01T00:00:01.000Z'),
      },
      {
        id: 'cursor-2',
        operationId: 'operation-2',
        entityType: 'ANUNCIO',
        entityId: 'announcement-2',
        operation: 'CREATE',
        payload: Buffer.from('{"titulo":"Otro aviso"}'),
        createdAt: new Date('2026-01-01T00:00:02.000Z'),
      },
    ]);

    await expect(
      service.getChanges(
        organizationId,
        '2026-01-01T00:00:00.000Z',
        undefined,
        organizationId,
        1,
      ),
    ).resolves.toEqual({
      items: [
        {
          operationId: 'operation-1',
          entityType: 'ANUNCIO',
          entityId: 'announcement-1',
          operation: 'CREATE',
          payload: { titulo: 'Aviso' },
          timestamp: '2026-01-01T00:00:01.000Z',
        },
      ],
      nextCursor: 'cursor-1',
      hasMore: true,
    });
    expect(prisma.syncQueue.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 2 }),
    );
  });

  it('rejects sync writes from a non-authority tenant member', async () => {
    await expect(
      service.applyChanges(
        {
          organizacionId: organizationId,
          lastSyncTimestamp: '2026-01-01T00:00:00.000Z',
          changes: [],
        } as DeltaSyncRequestDto,
        organizationId,
        'user-1',
        'MEMBER',
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
