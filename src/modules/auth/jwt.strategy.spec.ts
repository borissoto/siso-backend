import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { JwtStrategy } from './jwt.strategy';

describe('JwtStrategy', () => {
  const prisma = {
    usuario: { findUnique: jest.fn() },
  };
  let strategy: JwtStrategy;

  beforeEach(() => {
    jest.clearAllMocks();
    strategy = new JwtStrategy(
      { getOrThrow: () => 'test-secret-with-more-than-thirty-two-bytes' } as ConfigService,
      prisma as unknown as PrismaService,
    );
  });

  it('only accepts an active user loaded from persistence', async () => {
    prisma.usuario.findUnique.mockResolvedValue({
      id: 'user-1',
      estado: 'ACTIVO',
    });

    await expect(strategy.validate({ sub: 'user-1' })).resolves.toEqual({
      userId: 'user-1',
    });
    expect(prisma.usuario.findUnique).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: { id: true, estado: true },
    });
  });

  it('rejects deleted and inactive users', async () => {
    prisma.usuario.findUnique.mockResolvedValue(null);
    await expect(strategy.validate({ sub: 'deleted-user' })).rejects.toThrow(
      UnauthorizedException,
    );

    prisma.usuario.findUnique.mockResolvedValue({
      id: 'inactive-user',
      estado: 'FALLECIDO',
    });
    await expect(strategy.validate({ sub: 'inactive-user' })).rejects.toThrow(
      UnauthorizedException,
    );
  });
});
