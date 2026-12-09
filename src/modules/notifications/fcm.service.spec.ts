import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { buildFcmPayload, FcmService } from './fcm.service';

describe('FcmService', () => {
  it('sends Android as high-priority data so the app can render category channels', () => {
    const payload = buildFcmPayload('Title', 'Body', { noticiaId: 'news-1' });

    expect(payload.android).toEqual({ priority: 'high' });
    expect(payload.data).toEqual({
      noticiaId: 'news-1',
      title: 'Title',
      body: 'Body',
    });
    expect(payload.apns?.payload?.aps).toEqual({
      alert: { title: 'Title', body: 'Body' },
      sound: 'default',
    });
    expect(payload.webpush?.notification).toEqual({
      title: 'Title',
      body: 'Body',
    });
    expect('notification' in payload).toBe(false);
  });

  it('reports an unavailable service when no service-account path is configured', async () => {
    const config = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;
    const service = new FcmService(config);
    service.onModuleInit();

    await expect(
      service.sendToToken('token', 'Title', 'Body'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('rejects multicast batches above Firebase 500-token limit', async () => {
    const config = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;
    const service = new FcmService(config);

    await expect(
      service.sendMulticast(Array.from({ length: 501 }, () => 'token'), 'Title', 'Body'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
