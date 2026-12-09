import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { BlockchainAnchor } from '@prisma/client';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { AnchorHashDto } from './dto/anchor-batch.dto';

export interface AnchorBatchJob {
  anchorIds: string[];
  hashes: AnchorHashDto[];
  organizacionId: string;
}

@Injectable()
export class BlockchainService {
  private readonly logger = new Logger(BlockchainService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('blockchain-anchor')
    private readonly queue: Queue<AnchorBatchJob>,
  ) {}

  async enqueueAnchorBatch(
    hashes: AnchorHashDto[],
    tenantOrganizacionId: string,
  ) {
    if (hashes.some((item) => item.organizacionId !== tenantOrganizacionId)) {
      throw new ForbiddenException(
        'Todos los hashes deben pertenecer a la organización autenticada',
      );
    }

    const anchors = await this.prisma.$transaction(
      hashes.map((item) =>
        this.prisma.blockchainAnchor.create({
          data: {
            hash: item.hash,
            hashAnterior: item.hashAnterior ?? null,
            organizacionId: item.organizacionId,
            entidad: item.entidad,
            entidadId: item.entidadId,
            estado: 'PENDING',
          },
          select: { id: true },
        }),
      ),
    );
    const anchorIds = anchors.map(({ id }) => id);
    const jobId = randomUUID();

    try {
      await this.queue.add(
        'anchor-batch',
        { anchorIds, hashes, organizacionId: tenantOrganizacionId },
        {
          jobId,
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: 1000,
          removeOnFail: 5000,
        },
      );
    } catch (error) {
      const message = this.errorMessage(error);
      this.logger.error(
        `Could not enqueue blockchain anchor batch: ${message}`,
      );
      await this.prisma.blockchainAnchor.updateMany({
        where: { id: { in: anchorIds }, estado: 'PENDING' },
        data: { estado: 'FAILED', error: 'Could not enqueue anchor batch' },
      });
      throw new ServiceUnavailableException(
        'No se pudo encolar el lote de anclaje en blockchain',
      );
    }

    return { jobId, status: 'PENDING', anchorCount: anchorIds.length };
  }

  async getAnchorStatus(hash: string, organizacionId: string) {
    if (!hash.trim()) throw new BadRequestException('hash es obligatorio');
    const anchor: Pick<
      BlockchainAnchor,
      | 'hash'
      | 'hashAnterior'
      | 'entidad'
      | 'entidadId'
      | 'estado'
      | 'txId'
      | 'blockRef'
      | 'error'
      | 'createdAt'
    > | null = await this.prisma.blockchainAnchor.findFirst({
      where: { hash, organizacionId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        hash: true,
        hashAnterior: true,
        entidad: true,
        entidadId: true,
        estado: true,
        txId: true,
        blockRef: true,
        error: true,
        createdAt: true,
      },
    });
    if (!anchor)
      throw new NotFoundException('Anclaje blockchain no encontrado');

    return {
      hash: anchor.hash,
      hashAnterior: anchor.hashAnterior,
      entidad: anchor.entidad,
      entidadId: anchor.entidadId,
      status: anchor.estado,
      txId: anchor.txId,
      blockRef: anchor.blockRef,
      error: anchor.error,
      createdAt: anchor.createdAt.toISOString(),
    };
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
