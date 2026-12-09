import { INestApplication } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import { Server, ServerOptions } from 'socket.io';
import { RedisService } from './redis.service';

export class RedisIoAdapter extends IoAdapter {
  private readonly pubClient: Redis;
  private readonly subClient: Redis;

  constructor(
    app: INestApplication,
    redis: RedisService,
    private readonly origins: string[],
  ) {
    super(app);
    this.pubClient = redis.client.duplicate();
    this.subClient = redis.client.duplicate();
  }

  async connectToRedis(): Promise<void> {
    await Promise.all([this.pubClient.connect(), this.subClient.connect()]);
  }

  override createIOServer(
    port: number | undefined,
    options?: ServerOptions,
  ): Server {
    const server: Server = super.createIOServer(port, {
      ...options,
      cors: { origin: this.origins, credentials: true },
    });
    server.adapter(createAdapter(this.pubClient, this.subClient));
    return server;
  }

  override async dispose(): Promise<void> {
    await super.dispose();
    await Promise.all(
      [this.pubClient, this.subClient].map((client) =>
        client.status === 'end' ? Promise.resolve() : client.quit(),
      ),
    );
  }
}
