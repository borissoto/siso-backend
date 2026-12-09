import { ConflictException, GoneException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { CastVoteDto } from './dto/elections.dto';
import { ElectionsService } from './elections.service';

describe('ElectionsService', () => {
  const fixedTime = new Date('2026-12-07T12:00:00.000Z');
  let transaction: Record<string, Record<string, jest.Mock>>;
  let service: ElectionsService;

  const voteInput: CastVoteDto = { mesaId: 'mesa-1', candidatoId: 'candidato-1' };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(fixedTime);
    transaction = {
      procesoElectoral: { findFirst: jest.fn().mockResolvedValue({ id: 'election-1', estado: 'EN_CURSO' }) },
      mesa: { findFirst: jest.fn().mockResolvedValue({ id: 'mesa-1', estado: 'ABIERTA' }) },
      miembro: { findFirst: jest.fn().mockResolvedValue({ id: 'member-1', estadoVida: 'ACTIVO' }) },
      convocatoria: {
        findFirst: jest.fn().mockResolvedValue({ contenido: JSON.stringify({ candidatos: ['candidato-1'] }) }),
      },
      votoEmision: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve(data)),
      },
    };
    const prisma = {
      $transaction: jest.fn((operation: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
        operation(transaction as unknown as Prisma.TransactionClient),
      ),
    } as unknown as PrismaService;
    const config = { get: jest.fn().mockReturnValue(undefined) } as unknown as ConfigService;
    service = new ElectionsService(prisma, config);
  });

  afterEach(() => jest.useRealTimers());

  it('creates a vote commitment and a six-digit verification code for an active member', async () => {
    const vote = await service.castVote('election-1', 'org-1', 'member-1', voteInput);
    const expectedHash = createHash('sha256')
      .update(`candidato-1mesa-1member-1${fixedTime.toISOString()}`)
      .digest('hex');

    expect(vote.cifrado).toBe(expectedHash);
    expect(vote.rvvCodigo).toMatch(/^\d{6}$/);
    expect(transaction.votoEmision.create).toHaveBeenCalledTimes(1);
  });

  it('returns 410 for a deceased member', async () => {
    transaction.miembro.findFirst.mockResolvedValue({ id: 'member-1', estadoVida: 'FALLECIDO' });

    await expect(service.castVote('election-1', 'org-1', 'member-1', voteInput)).rejects.toBeInstanceOf(
      GoneException,
    );
    expect(transaction.votoEmision.create).not.toHaveBeenCalled();
  });

  it('returns 409 when the member already voted at the table', async () => {
    transaction.votoEmision.findFirst.mockResolvedValue({ id: 'vote-1' });

    await expect(service.castVote('election-1', 'org-1', 'member-1', voteInput)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(transaction.votoEmision.create).not.toHaveBeenCalled();
  });
});
