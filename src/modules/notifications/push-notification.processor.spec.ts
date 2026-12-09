import { Job, Queue } from 'bullmq';
import { PrismaService } from '../../database/prisma.service';
import { FcmService } from './fcm.service';
import { PushNotificationJobService } from './push-notification.processor';

describe('PushNotificationJobService', () => {
  it('forwards a death event hash to the recipient push payload', async () => {
    const prisma = {
      usuario: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'user-1',
          fcmToken: 'device-token',
        }),
      },
    };
    const fcm = { sendToToken: jest.fn().mockResolvedValue('message-id') };
    const queue = { add: jest.fn() };
    const service = new PushNotificationJobService(
      prisma as unknown as PrismaService,
      fcm as unknown as FcmService,
      queue as unknown as Queue,
    );

    await service.process({
      id: 'death-notification-1',
      data: {
        recipientUserId: 'user-1',
        bajaId: 'death-request-1',
        tipo: 'FALLECIMIENTO',
        title: 'Death request',
        body: 'Review required',
        hash: 'verified-event-hash',
      },
    } as Job);

    expect(fcm.sendToToken).toHaveBeenCalledWith(
      'device-token',
      'Death request',
      'Review required',
      {
        bajaId: 'death-request-1',
        tipo: 'FALLECIMIENTO',
        hash: 'verified-event-hash',
      },
    );
  });

  it('fans organization notifications out only to active members with device tokens', async () => {
    const prisma = {
      miembro: {
        findMany: jest.fn().mockResolvedValue([{ usuarioId: 'user-2' }]),
      },
    };
    const fcm = { sendToToken: jest.fn() };
    const queue = { add: jest.fn().mockResolvedValue(undefined) };
    const service = new PushNotificationJobService(
      prisma as unknown as PrismaService,
      fcm as unknown as FcmService,
      queue as unknown as Queue,
    );
    const job = {
      id: 'urgent-news-1',
      data: {
        organizacionId: 'org-1',
        noticiaId: 'news-1',
        titulo: 'Urgent update',
        contenido: 'Please read',
        tipo: 'COMUNICADO',
        hash: 'notification-hash',
      },
    } as Job;

    await service.process(job);

    expect(prisma.miembro.findMany).toHaveBeenCalledWith({
      where: {
        organizacionId: 'org-1',
        estadoVida: 'ACTIVO',
        usuario: { estado: 'ACTIVO', fcmToken: { not: null } },
      },
      select: { usuarioId: true },
    });
    expect(queue.add).toHaveBeenCalledWith(
      'send-push-notification-to-user',
      expect.objectContaining({
        recipientUserId: 'user-2',
        title: 'Urgent update',
        body: 'Please read',
        noticiaId: 'news-1',
        tipo: 'COMUNICADO',
        hash: 'notification-hash',
      }),
      { jobId: 'push-urgent-news-1-user-2' },
    );
    expect(fcm.sendToToken).not.toHaveBeenCalled();
  });
});
