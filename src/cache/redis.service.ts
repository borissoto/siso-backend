import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private hasLoggedConnectionError = false;
  readonly client: Redis;

  constructor(config: ConfigService) {
    this.client = new Redis(config.get<string>('REDIS_URL', 'redis://localhost:6379'), {
      lazyConnect: true,
      maxRetriesPerRequest: null,
    });
    this.client.on('error', (error: Error) => {
      if (this.hasLoggedConnectionError) return;
      this.hasLoggedConnectionError = true;
      this.logger.warn(`Redis connection error: ${error.message}`);
    });
    this.client.on('ready', () => {
      this.hasLoggedConnectionError = false;
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status !== 'end') await this.client.quit();
  }
}