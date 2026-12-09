import { Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { isUUID } from 'class-validator';
import { Namespace, Socket } from 'socket.io';
import { PrismaService } from '../../database/prisma.service';

interface NotificationJwtPayload {
  sub?: string;
  userId?: string;
  exp?: number;
}

@WebSocketGateway({
  namespace: '/notifications',
  cors: { origin: true, credentials: true },
})
export class NotificationsGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  private server?: Namespace;

  private readonly logger = new Logger(NotificationsGateway.name);
  private readonly authExpiryTimers = new WeakMap<Socket, NodeJS.Timeout>();

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    try {
      const tokenValue: unknown = client.handshake.auth?.token;
      if (typeof tokenValue !== 'string' || tokenValue.trim() === '') {
        throw new UnauthorizedException('Socket authentication token is required');
      }

      const token = tokenValue.startsWith('Bearer ')
        ? tokenValue.slice('Bearer '.length)
        : tokenValue;
      const payload =
        await this.jwt.verifyAsync<NotificationJwtPayload>(token);
      const userId = payload.userId ?? payload.sub;
      if (!userId || !payload.exp || payload.exp * 1000 <= Date.now()) {
        throw new UnauthorizedException('Socket token is invalid or expired');
      }

      const user = await this.prisma.usuario.findFirst({
        where: { id: userId, estado: 'ACTIVO' },
        select: { id: true },
      });
      if (!user) throw new UnauthorizedException('Socket user is not active');

      const rooms = [`user:${userId}`];
      const orgId: unknown = client.handshake.auth?.orgId;
      if (orgId !== undefined) {
        if (typeof orgId !== 'string' || !isUUID(orgId)) {
          throw new UnauthorizedException('Organization identifier is invalid');
        }
        const membership = await this.prisma.miembro.findFirst({
          where: {
            usuarioId: userId,
            organizacionId: orgId,
            estadoVida: 'ACTIVO',
          },
          select: { id: true },
        });
        if (!membership) {
          throw new UnauthorizedException(
            'User is not an active member of this organization',
          );
        }
        rooms.push(`org:${orgId}`);
      }

      await client.join(rooms);
      client.data.userId = userId;
      const expiryTimer = setTimeout(
        () => client.disconnect(true),
        Math.min(
          payload.exp * 1000 - Date.now(),
          2_147_483_647,
        ),
      );
      this.authExpiryTimers.set(client, expiryTimer);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown error';
      this.logger.warn(`Rejected notification socket connection: ${reason}`);
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    const timer = this.authExpiryTimers.get(client);
    if (timer) clearTimeout(timer);
    this.authExpiryTimers.delete(client);
  }

  emitToUser(userId: string, event: string, payload: unknown): void {
    this.server?.to(`user:${userId}`).emit(event, payload);
  }

  emitToOrg(orgId: string, event: string, payload: unknown): void {
    this.server?.to(`org:${orgId}`).emit(event, payload);
  }
}
