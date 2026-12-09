import { Job } from 'bullmq';
import { PrismaService } from '../../database/prisma.service';
import { AnchorBatchJob } from './blockchain.service';
import { BlockchainGateway } from './blockchain.gateway';
import { BlockchainProcessor } from './blockchain.processor';
import { FabricService } from './fabric.service';

describe('BlockchainProcessor', () => {
  const jobData: AnchorBatchJob = {
    anchorIds: ['anchor-1'],
    hashes: [
      {
        hash: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        organizacionId: '00000000-0000-4000-8000-000000000001',
        entidad: 'DOCUMENTO',
        entidadId: 'document-1',
      },
    ],
    organizacionId: '00000000-0000-4000-8000-000000000001',
  };
  const result = { txId: 'tx-1', blockNumber: 42 };
  let prisma: { blockchainAnchor: { updateMany: jest.Mock } };
  let fabric: { submitAnchorBatch: jest.Mock };
  let gateway: { emitAnchored: jest.Mock };
  let processor: BlockchainProcessor;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = {
      blockchainAnchor: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    fabric = { submitAnchorBatch: jest.fn().mockResolvedValue(result) };
    gateway = { emitAnchored: jest.fn().mockResolvedValue(undefined) };
    processor = new BlockchainProcessor(
      prisma as unknown as PrismaService,
      fabric as unknown as FabricService,
      gateway as unknown as BlockchainGateway,
    );
  });

  it('confirms anchors and publishes the anchored event after Fabric succeeds', async () => {
    const job = {
      data: jobData,
      opts: { attempts: 3 },
      attemptsMade: 0,
    } as Job<AnchorBatchJob>;

    await expect(processor.process(job)).resolves.toEqual(result);

    expect(fabric.submitAnchorBatch).toHaveBeenCalledWith([
      { ...jobData.hashes[0], hashAnterior: null },
    ]);
    expect(prisma.blockchainAnchor.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['anchor-1'] }, estado: 'PENDING' },
        data: {
          txId: result.txId,
          blockRef: '42',
          estado: 'CONFIRMED',
          error: null,
        },
      }),
    );
    expect(gateway.emitAnchored).toHaveBeenCalledWith({
      organizacionId: jobData.organizacionId,
      txId: result.txId,
      blockNumber: result.blockNumber,
      anchorCount: 1,
    });
  });

  it('marks anchors failed on the final failed attempt', async () => {
    fabric.submitAnchorBatch.mockRejectedValue(new Error('Fabric offline'));
    const job = {
      data: jobData,
      opts: { attempts: 1 },
      attemptsMade: 0,
    } as Job<AnchorBatchJob>;

    await expect(processor.process(job)).rejects.toThrow('Fabric offline');

    expect(prisma.blockchainAnchor.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['anchor-1'] }, estado: 'PENDING' },
        data: { estado: 'FAILED', error: 'Fabric offline' },
      }),
    );
    expect(gateway.emitAnchored).not.toHaveBeenCalled();
  });
});
