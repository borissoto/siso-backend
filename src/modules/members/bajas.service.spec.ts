import { ForbiddenException } from '@nestjs/common';
import { Queue } from 'bullmq';
import { MinioService } from '../../storage/minio.service';
import { PrismaService } from '../../database/prisma.service';
import { TenantContext, BajasService } from './bajas.service';

describe('BajasService', () => {
  const transaction = {
    bajaDefinitiva: { findUnique: jest.fn(), updateMany: jest.fn() },
    nivel: { findFirst: jest.fn() },
    miembro: { updateMany: jest.fn(), findMany: jest.fn() },
    auditoria: { create: jest.fn() },
    blockchainAnchor: { create: jest.fn() },
  };
  const prisma = { $transaction: jest.fn() };
  const minio = {};
  const queue = { add: jest.fn() };
  let service: BajasService;
  const tenant: TenantContext = {
    organizacionId: '00000000-0000-4000-8000-000000000001',
    miembroId: 'approver-member',
    nivelId: 'root-level',
    rol: 'AUTORIDAD',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation((work: (tx: typeof transaction) => Promise<unknown>) =>
      work(transaction),
    );
    service = new BajasService(
      prisma as unknown as PrismaService,
      minio as MinioService,
      queue as unknown as Queue,
    );
  });

  it('updates all user memberships and closes a request approved at the hierarchy root', async () => {
    transaction.bajaDefinitiva.findUnique.mockResolvedValue({
      id: 'death-request',
      organizacionId: tenant.organizacionId,
      usuarioId: 'deceased-user',
      estado: 'NOTIFICADA',
      nivelAprobadorId: 'root-level',
      autoridadAprobadoraId: 'old-approver',
      motivo: 'Fallecimiento',
      hash: 'previous-hash',
      cadenaNotificaciones: [{ hash: 'previous-hash' }],
    });
    transaction.nivel.findFirst.mockResolvedValue({ padreId: null });
    transaction.miembro.updateMany.mockResolvedValue({ count: 2 });
    transaction.bajaDefinitiva.updateMany.mockResolvedValue({ count: 1 });

    await expect(service.approve('death-request', tenant, 'approver-user')).resolves.toMatchObject({
      id: 'death-request',
      estado: 'CERRADA',
    });

    expect(transaction.miembro.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { usuarioId: 'deceased-user' },
        data: expect.objectContaining({ estadoVida: 'FALLECIDO' }),
      }),
    );
    expect(transaction.bajaDefinitiva.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ nivelAprobadorId: 'root-level' }),
        data: expect.objectContaining({ estado: 'CERRADA' }),
      }),
    );
    expect(transaction.auditoria.create).toHaveBeenCalled();
    expect(transaction.blockchainAnchor.create).toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('includes the approval event hash in notifications sent to higher levels', async () => {
    transaction.bajaDefinitiva.findUnique.mockResolvedValue({
      id: 'death-request',
      organizacionId: tenant.organizacionId,
      usuarioId: 'deceased-user',
      estado: 'PENDIENTE',
      nivelAprobadorId: 'middle-level',
      autoridadAprobadoraId: 'middle-approver',
      motivo: 'Fallecimiento',
      hash: 'request-hash',
      cadenaNotificaciones: [{ hash: 'request-hash' }],
    });
    transaction.nivel.findFirst
      .mockResolvedValueOnce({ padreId: 'root-level' })
      .mockResolvedValueOnce({ id: 'root-level', padreId: null });
    transaction.miembro.findMany.mockResolvedValue([
      { id: 'root-member', usuarioId: 'root-user' },
    ]);
    transaction.miembro.updateMany.mockResolvedValue({ count: 2 });
    transaction.bajaDefinitiva.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.approve(
      'death-request',
      { ...tenant, nivelId: 'middle-level' },
      'middle-user',
    );

    expect(result.estado).toBe('NOTIFICADA');
    expect(queue.add).toHaveBeenCalledWith(
      'push-notification',
      expect.objectContaining({
        recipientUserId: 'root-user',
        bajaId: 'death-request',
        tipo: 'FALLECIMIENTO',
        hash: result.hash,
      }),
      { jobId: `death-request-${result.hash.slice(0, 12)}-root-member` },
    );
  });

  it('forbids resolving a request from another organization', async () => {
    transaction.bajaDefinitiva.findUnique.mockResolvedValue({
      id: 'death-request',
      organizacionId: '00000000-0000-4000-8000-000000000002',
    });

    await expect(service.approve('death-request', tenant, 'approver-user')).rejects.toThrow(
      ForbiddenException,
    );
    expect(transaction.miembro.updateMany).not.toHaveBeenCalled();
  });
});
