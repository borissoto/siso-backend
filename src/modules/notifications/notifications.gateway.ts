import { WebSocketGateway } from '@nestjs/websockets';

@WebSocketGateway({ namespace: '/notifications', cors: { origin: true, credentials: true } })
export class NotificationsGateway {}