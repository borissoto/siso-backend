import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import { PrismaService } from '../../database/prisma.service';
import { AnchorBatchJob, BlockchainService } from './blockchain.service';
import { AnchorHashDto } from './dto/anchor-batch.dto';

describe('BlockchainService', () => {
  const organizationId = '00000000-0000-4000-8000-000000000001';
  const hash: AnchorHashDto = {
    hash: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    hashAnterior: null,
    organizacionId: organizationId,
    entidad: 'DOCUMENTO',
    entidadId: 'document-1',
  };
  let prisma: {
    $transaction: jest.Mock;
    blockchainAnchor: {
      create: jest.Mock;
      updateMany: jest.Mock;
      findFirst: jest.Mock;
    };
  };
  let queue: { add: jest.Mock };
  let service: BlockchainService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = {
      $transaction: jest.fn().mockResolvedValue([{ id: 'anchor-1' }]),
      blockchainAnchor: {
        create: jest.fn().mockResolvedValue({ id: 'anchor-1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn(),
      },
    };
    queue = { add: jest.fn().mockResolvedValue({}) };
    service = new BlockchainService(
      prisma as unknown as PrismaService,
      queue as unknown as Queue<AnchorBatchJob>,
    );
  });

  it('persists and queues a tenant-owned batch', async () => {
    const result = await service.enqueueAnchorBatch([hash], organizationId);

    expect(result).toMatchObject({
      status: 'PENDING',
      anchorCount: 1,
    });
    expect(result.jobId).toBeTruthy();
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith(
      'anchor-batch',
      {
        anchorIds: ['anchor-1'],
        hashes: [hash],
        organizacionId: organizationId,
      },
      expect.objectContaining({ attempts: 3 }),
    );
  });

  it('rejects batches that do not belong to the authenticated tenant', async () => {
    await expect(
      service.enqueueAnchorBatch(
        [hash],
        '00000000-0000-4000-8000-000000000002',
      ),
    ).rejects.toThrow(ForbiddenException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('marks anchors failed when the queue rejects the job', async () => {
    queue.add.mockRejectedValue(new Error('Redis unavailable'));

    await expect(
      service.enqueueAnchorBatch([hash], organizationId),
    ).rejects.toThrow(ServiceUnavailableException);

    expect(prisma.blockchainAnchor.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['anchor-1'] }, estado: 'PENDING' },
        data: { estado: 'FAILED', error: 'Could not enqueue anchor batch' },
      }),
    );
  });
});
