import {
  Controller,
  Get,
  ServiceUnavailableException,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { connect } from 'node:net';
import { RedisService } from '../../cache/redis.service';
import { PrismaService } from '../../database/prisma.service';
import { MinioService } from '../../storage/minio.service';
import { Public } from '../../common/decorators/public.decorator';

@Public()
@ApiTags('health')
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly minio: MinioService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Liveness check' })
  getHealth(): { status: string; timestamp: string } {
    return { status: 'ok', timestamp: new Date().toISOString() };
  }

  @Get('live')
  @ApiOperation({ summary: 'Liveness probe' })
  getLiveness(): { status: string } {
    return { status: 'ok' };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness probe for configured dependencies' })
  async getReadiness(): Promise<Record<string, unknown>> {
    const [postgres, redis, minio, fabric] = await Promise.all([
      this.checkDependency(() => this.prisma.$queryRaw`SELECT 1`),
      this.checkDependency(() => this.redis.client.ping()),
      this.checkDependency(async () => {
        const bucketExists = await this.minio.client.bucketExists(this.minio.bucket);
        if (!bucketExists) throw new Error('Configured bucket does not exist');
      }),
      this.checkFabric(),
    ]);
    const checks = { postgres, redis, minio, fabric };
    const ready = Object.values(checks).every((check) => check.status === 'up');

    if (!ready) {
      throw new ServiceUnavailableException({ status: 'error', checks });
    }
    return { status: 'ok', checks };
  }

  private async checkDependency(
    probe: () => Promise<unknown>,
  ): Promise<{ status: 'up' | 'down' }> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        probe(),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => reject(new Error('Health check timed out')), 1500);
        }),
      ]);
      return { status: 'up' };
    } catch {
      return { status: 'down' };
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  private async checkFabric(): Promise<{ status: 'up' | 'down' | 'not_configured' }> {
    const address = this.config.get<string>('FABRIC_GATEWAY');
    if (!address) return { status: 'not_configured' };

    try {
      const endpoint = new URL(address.includes('://') ? address : `grpcs://${address}`);
      return await new Promise((resolve) => {
        const socket = connect({ host: endpoint.hostname, port: Number(endpoint.port) || 7051 });
        const timeout = setTimeout(() => {
          socket.destroy();
          resolve({ status: 'down' });
        }, 1500);
        socket.once('connect', () => {
          clearTimeout(timeout);
          socket.end();
          resolve({ status: 'up' });
        });
        socket.once('error', () => {
          clearTimeout(timeout);
          resolve({ status: 'down' });
        });
      });
    } catch {
      return { status: 'down' };
    }
  }
}