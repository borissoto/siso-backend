import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsGateway } from './notifications.gateway';
import { Socket } from 'socket.io';

describe('NotificationsGateway', () => {
  const activeOrgId = '00000000-0000-4000-8000-000000000001';
  let jwt: { verifyAsync: jest.Mock };
  let prisma: {
    usuario: { findFirst: jest.Mock };
    miembro: { findFirst: jest.Mock };
  };
  let gateway: NotificationsGateway;

  beforeEach(() => {
    jwt = {
      verifyAsync: jest.fn().mockResolvedValue({
        userId: 'user-1',
        exp: Math.floor(Date.now() / 1000) + 60,
      }),
    };
    prisma = {
      usuario: { findFirst: jest.fn().mockResolvedValue({ id: 'user-1' }) },
      miembro: { findFirst: jest.fn().mockResolvedValue({ id: 'member-1' }) },
    };
    gateway = new NotificationsGateway(
      jwt as unknown as JwtService,
      prisma as unknown as PrismaService,
    );
  });

  it('joins the user and validated active-organization rooms', async () => {
    const client = {
      handshake: { auth: { token: 'signed-token', orgId: activeOrgId } },
      join: jest.fn(),
      disconnect: jest.fn(),
      data: {},
    } as unknown as Socket;

    await gateway.handleConnection(client);

    expect(jwt.verifyAsync).toHaveBeenCalledWith('signed-token');
    expect(prisma.miembro.findFirst).toHaveBeenCalledWith({
      where: {
        usuarioId: 'user-1',
        organizacionId: activeOrgId,
        estadoVida: 'ACTIVO',
      },
      select: { id: true },
    });
    expect(client.join).toHaveBeenCalledWith([
      'user:user-1',
      `org:${activeOrgId}`,
    ]);
    gateway.handleDisconnect(client);
  });

  it('disconnects when the organization membership is not active', async () => {
    prisma.miembro.findFirst.mockResolvedValue(null);
    const client = {
      handshake: { auth: { token: 'signed-token', orgId: activeOrgId } },
      join: jest.fn(),
      disconnect: jest.fn(),
      data: {},
    } as unknown as Socket;

    await gateway.handleConnection(client);

    expect(client.join).not.toHaveBeenCalled();
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it('does not accept credentials from the query string', async () => {
    const client = {
      handshake: { auth: {}, query: { token: 'signed-token' } },
      join: jest.fn(),
      disconnect: jest.fn(),
      data: {},
    } as unknown as Socket;

    await gateway.handleConnection(client);

    expect(jwt.verifyAsync).not.toHaveBeenCalled();
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });
});
