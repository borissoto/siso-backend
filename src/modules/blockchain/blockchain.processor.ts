import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '../../database/prisma.service';
import { AnchorBatchResult, FabricService } from './fabric.service';
import { AnchorBatchJob } from './blockchain.service';
import { BlockchainGateway } from './blockchain.gateway';

@Processor('blockchain-anchor')
@Injectable()
export class BlockchainProcessor extends WorkerHost {
  private readonly logger = new Logger(BlockchainProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fabric: FabricService,
    private readonly gateway: BlockchainGateway,
  ) {
    super();
  }

  async process(job: Job<AnchorBatchJob>): Promise<AnchorBatchResult> {
    const { anchorIds, hashes, organizacionId } = job.data;
    try {
      const result = await this.fabric.submitAnchorBatch(
        hashes.map((hash) => ({
          ...hash,
          hashAnterior: hash.hashAnterior ?? null,
        })),
      );
      const update = await this.prisma.blockchainAnchor.updateMany({
        where: { id: { in: anchorIds }, estado: 'PENDING' },
        data: {
          txId: result.txId,
          blockRef: String(result.blockNumber),
          estado: 'CONFIRMED',
          error: null,
        },
      });
      if (update.count !== anchorIds.length) {
        throw new Error(
          'Not all blockchain anchors were updated after submission',
        );
      }

      await this.gateway.emitAnchored({
        organizacionId,
        txId: result.txId,
        blockNumber: result.blockNumber,
        anchorCount: anchorIds.length,
      });
      return result;
    } catch (error) {
      const attempts = job.opts.attempts ?? 1;
      const finalAttempt = job.attemptsMade + 1 >= attempts;
      if (finalAttempt) {
        const message = this.errorMessage(error).slice(0, 1000);
        await this.prisma.blockchainAnchor.updateMany({
          where: { id: { in: anchorIds }, estado: 'PENDING' },
          data: { estado: 'FAILED', error: message },
        });
        this.logger.error(`Blockchain anchor job ${job.id} failed: ${message}`);
      }
      throw error;
    }
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
