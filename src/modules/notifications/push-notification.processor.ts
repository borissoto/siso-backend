import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { PrismaService } from '../../database/prisma.service';
import { FcmService } from './fcm.service';

interface PushNotificationJobData {
  recipientUserId?: string;
  organizacionId?: string;
  noticiaId?: string;
  bajaId?: string;
  title?: string;
  body?: string;
  titulo?: string;
  contenido?: string;
  tipo?: string;
  hash?: string;
}

@Injectable()
export class PushNotificationJobService {
  private readonly logger = new Logger(PushNotificationJobService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fcm: FcmService,
    @InjectQueue('push-notification')
    private readonly pushQueue: Queue<PushNotificationJobData>,
  ) {}

  async process(job: Job<PushNotificationJobData>): Promise<void> {
    const data = job.data;
    const title = data.title ?? data.titulo;
    const body = data.body ?? data.contenido;
    if (!title || !body) {
      throw new Error('Push notification job requires a title and body');
    }

    if (data.organizacionId) {
      const members = await this.prisma.miembro.findMany({
        where: {
          organizacionId: data.organizacionId,
          estadoVida: 'ACTIVO',
          usuario: { estado: 'ACTIVO', fcmToken: { not: null } },
        },
        select: { usuarioId: true },
      });
      await Promise.all(
        members.map(({ usuarioId }) =>
          this.pushQueue.add(
            'send-push-notification-to-user',
            {
              recipientUserId: usuarioId,
              title,
              body,
              noticiaId: data.noticiaId,
              bajaId: data.bajaId,
              tipo: data.tipo,
              hash: data.hash,
            },
            {
              jobId: `push-${String(job.id)}-${usuarioId}`,
            },
          ),
        ),
      );
      return;
    }

    if (!data.recipientUserId) {
      throw new Error('Push notification job requires a user or organization');
    }
    const user = await this.prisma.usuario.findFirst({
      where: { id: data.recipientUserId, estado: 'ACTIVO' },
      select: { id: true, fcmToken: true },
    });
    if (!user?.fcmToken) {
      this.logger.warn(
        `Skipping push notification for user ${data.recipientUserId}: no active FCM token.`,
      );
      return;
    }

    try {
      await this.fcm.sendToToken(user.fcmToken, title, body, {
        ...(data.noticiaId ? { noticiaId: data.noticiaId } : {}),
        ...(data.bajaId ? { bajaId: data.bajaId } : {}),
        ...(data.tipo ? { tipo: data.tipo } : {}),
        ...(data.hash ? { hash: data.hash } : {}),
      });
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'messaging/registration-token-not-registered'
      ) {
        await this.prisma.usuario.updateMany({
          where: { id: user.id, fcmToken: user.fcmToken },
          data: { fcmToken: null },
        });
        this.logger.warn(`Removed expired FCM token for user ${user.id}.`);
        return;
      }
      throw error;
    }
  }
}

@Processor('push-notification')
export class PushNotificationProcessor extends WorkerHost {
  constructor(private readonly notifications: PushNotificationJobService) {
    super();
  }

  process(job: Job<PushNotificationJobData>): Promise<void> {
    return this.notifications.process(job);
  }
}

@Processor('push-notifications')
export class PushNotificationsProcessor extends WorkerHost {
  constructor(private readonly notifications: PushNotificationJobService) {
    super();
  }

  process(job: Job<PushNotificationJobData>): Promise<void> {
    return this.notifications.process(job);
  }
}
