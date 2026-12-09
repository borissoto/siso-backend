import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import Redis from 'ioredis';
import { Server } from 'socket.io';
import { RedisService } from '../../cache/redis.service';

const ANCHORED_CHANNEL = 'blockchain:anchored';

export interface BlockchainAnchoredEvent {
  organizacionId: string;
  txId: string;
  blockNumber: number;
  anchorCount: number;
}

@WebSocketGateway({
  namespace: '/blockchain',
  cors: { origin: true, credentials: true },
})
@Injectable()
export class BlockchainGateway implements OnModuleInit, OnModuleDestroy {
  @WebSocketServer()
  private server?: Server;

  private readonly logger = new Logger(BlockchainGateway.name);
  private readonly subscriber: Redis;

  constructor(private readonly redis: RedisService) {
    this.subscriber = redis.client.duplicate();
  }

  onModuleInit(): void {
    this.subscriber.on('message', this.onMessage);
    void this.subscriber.subscribe(ANCHORED_CHANNEL).catch((error: unknown) => {
      this.logger.error(
        `Could not subscribe to blockchain events: ${this.errorMessage(error)}`,
      );
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.subscriber.removeListener('message', this.onMessage);
    if (this.subscriber.status !== 'end') await this.subscriber.quit();
  }

  async emitAnchored(event: BlockchainAnchoredEvent): Promise<void> {
    try {
      await this.redis.client.publish(ANCHORED_CHANNEL, JSON.stringify(event));
    } catch (error) {
      this.logger.error(
        `Could not publish blockchain event: ${this.errorMessage(error)}`,
      );
    }
  }

  private readonly onMessage = (channel: string, message: string): void => {
    if (channel !== ANCHORED_CHANNEL) return;
    try {
      const event = JSON.parse(message) as BlockchainAnchoredEvent;
      this.server?.local.emit(ANCHORED_CHANNEL, event);
    } catch (error) {
      this.logger.error(
        `Could not forward blockchain event: ${this.errorMessage(error)}`,
      );
    }
  };

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
