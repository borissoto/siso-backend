import { Module } from '@nestjs/common';
import { QueueModule } from '../../queue/queue.module';
import { FcmService } from './fcm.service';
import { NotificationsGateway } from './notifications.gateway';
import {
  PushNotificationJobService,
  PushNotificationProcessor,
  PushNotificationsProcessor,
} from './push-notification.processor';

@Module({
  imports: [QueueModule],
  providers: [
    NotificationsGateway,
    FcmService,
    PushNotificationJobService,
    PushNotificationProcessor,
    PushNotificationsProcessor,
  ],
  exports: [NotificationsGateway, FcmService],
})
export class NotificationsModule {}