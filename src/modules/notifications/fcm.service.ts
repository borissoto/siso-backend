import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import {
  BatchResponse,
  getMessaging,
  Message,
  Messaging,
} from 'firebase-admin/messaging';

export function buildFcmPayload(
  title: string,
  body: string,
  data: Record<string, string>,
): Pick<Message, 'android' | 'apns' | 'webpush' | 'data'> {
  return {
    android: { priority: 'high' },
    apns: {
      payload: {
        aps: {
          alert: { title, body },
          sound: 'default',
        },
      },
    },
    webpush: { notification: { title, body } },
    data: { ...data, title, body },
  };
}

@Injectable()
export class FcmService implements OnModuleInit {
  private readonly logger = new Logger(FcmService.name);
  private messaging?: Messaging;

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    const serviceAccountPath = this.config.get<string>(
      'FCM_SERVICE_ACCOUNT_JSON',
    );
    if (!serviceAccountPath) {
      this.logger.warn(
        'FCM is not configured; push notification jobs will fail until FCM_SERVICE_ACCOUNT_JSON is set.',
      );
      return;
    }

    const app =
      getApps().find((candidate) => candidate.name === 'siso-fcm') ??
      initializeApp(
        { credential: cert(serviceAccountPath) },
        'siso-fcm',
      );
    this.messaging = getMessaging(app);
  }

  async sendToToken(
    token: string,
    title: string,
    body: string,
    data: Record<string, string> = {},
  ): Promise<string> {
    return this.getMessaging().send({
      token,
      ...buildFcmPayload(title, body, data),
    });
  }

  async sendMulticast(
    tokens: string[],
    title: string,
    body: string,
    data: Record<string, string> = {},
  ): Promise<BatchResponse> {
    if (tokens.length === 0 || tokens.length > 500) {
      throw new BadRequestException(
        'FCM multicast requires between 1 and 500 tokens',
      );
    }
    return this.getMessaging().sendEachForMulticast({
      tokens,
      ...buildFcmPayload(title, body, data),
    });
  }

  private getMessaging(): Messaging {
    if (!this.messaging) {
      throw new ServiceUnavailableException(
        'Firebase Cloud Messaging is not configured',
      );
    }
    return this.messaging;
  }
}
