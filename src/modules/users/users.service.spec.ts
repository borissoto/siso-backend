import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { UsersService } from './users.service';

describe('UsersService', () => {
  const prisma = {
    usuario: {
      updateMany: jest.fn(),
    },
  };
  let service: UsersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new UsersService(prisma as unknown as PrismaService);
  });

  it('stores the FCM token only for the authenticated active user', async () => {
    prisma.usuario.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.registerFcmToken('user-1', 'registration-token'),
    ).resolves.toBeUndefined();

    expect(prisma.usuario.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', estado: 'ACTIVO' },
      data: { fcmToken: 'registration-token' },
    });
  });

  it('does not register a token for a missing or inactive user', async () => {
    prisma.usuario.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.registerFcmToken('user-1', 'registration-token'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
