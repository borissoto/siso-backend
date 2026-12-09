import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../../database/prisma.service';
import { RedisService } from '../../cache/redis.service';
import {
  Counter,
  Gauge,
  Histogram,
  collectDefaultMetrics,
} from 'prom-client';

@Injectable()
export class MetricsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MetricsService.name);
  private readonly dbConnections = new Gauge({
    name: 'db_connections_active',
    help: 'Number of active PostgreSQL connections.',
  });
  private readonly cacheHitRatio = new Gauge({
    name: 'redis_cache_hit_ratio',
    help: 'Redis keyspace hit ratio from the server statistics.',
  });
  private readonly queueSize = new Gauge({
    name: 'bullmq_queue_size',
    help: 'Number of BullMQ jobs by queue and state.',
    labelNames: ['queue', 'state'],
  });
  private readonly queueStates = [
    'waiting',
    'active',
    'delayed',
    'waiting-children',
    'prioritized',
  ] as const;
  private readonly metricErrors = new Set<string>();
  private refreshTimer?: NodeJS.Timeout;

  readonly requests = new Counter({
    name: 'http_requests_total',
    help: 'Total number of HTTP requests.',
    labelNames: ['method', 'route', 'status_code'],
  });
  readonly duration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration in seconds.',
    labelNames: ['method', 'route'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  });

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @InjectQueue('media-upload') private readonly mediaUploadQueue: Queue,
    @InjectQueue('push-notification') private readonly pushQueue: Queue,
    @InjectQueue('blockchain-anchor') private readonly blockchainQueue: Queue,
    @InjectQueue('backups') private readonly backupQueue: Queue,
    @InjectQueue('cron') private readonly cronQueue: Queue,
  ) {
    collectDefaultMetrics();
  }

  onModuleInit(): void {
    if (process.env.NODE_ROLE === 'worker') return;
    void this.refreshOperationalMetrics();
    this.refreshTimer = setInterval(
      () => void this.refreshOperationalMetrics(),
      15_000,
    );
    this.refreshTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
  }

  private async refreshOperationalMetrics(): Promise<void> {
    await Promise.all([
      this.refreshDatabaseConnections(),
      this.refreshRedisHitRatio(),
      this.refreshQueueSizes(),
    ]);
  }

  private async refreshDatabaseConnections(): Promise<void> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ active: bigint }>>`
        SELECT COUNT(*) AS active
        FROM pg_stat_activity
        WHERE datname = current_database() AND state = 'active'
      `;
      if (!rows[0]) throw new Error('PostgreSQL returned no connection count');
      this.dbConnections.set(Number(rows[0].active));
      this.clearMetricError('database');
    } catch (error) {
      this.logMetricError('database', error);
    }
  }

  private async refreshRedisHitRatio(): Promise<void> {
    try {
      const stats = await this.redis.client.info('stats');
      const values = new Map(
        stats
          .split(/\r?\n/)
          .filter((line) => line.includes(':'))
          .map((line) => {
            const separator = line.indexOf(':');
            return [line.slice(0, separator), line.slice(separator + 1)];
          }),
      );
      const hits = Number(values.get('keyspace_hits'));
      const misses = Number(values.get('keyspace_misses'));
      if (!Number.isFinite(hits) || !Number.isFinite(misses)) {
        throw new Error('Redis INFO stats omitted keyspace hit counters');
      }
      this.cacheHitRatio.set(hits + misses === 0 ? 0 : hits / (hits + misses));
      this.clearMetricError('redis');
    } catch (error) {
      this.logMetricError('redis', error);
    }
  }

  private async refreshQueueSizes(): Promise<void> {
    const queues = [
      this.mediaUploadQueue,
      this.pushQueue,
      this.blockchainQueue,
      this.backupQueue,
      this.cronQueue,
    ];
    try {
      const counts = await Promise.all(
        queues.map((queue) => queue.getJobCounts(...this.queueStates)),
      );
      counts.forEach((queueCounts, index) => {
        const queue = queues[index];
        if (!queue) throw new Error('BullMQ queue count is missing');
        for (const state of this.queueStates) {
          this.queueSize.set(
            { queue: queue.name, state },
            queueCounts[state] ?? 0,
          );
        }
      });
      this.clearMetricError('bullmq');
    } catch (error) {
      this.logMetricError('bullmq', error);
    }
  }

  private logMetricError(name: string, error: unknown): void {
    if (this.metricErrors.has(name)) return;
    this.metricErrors.add(name);
    const message = error instanceof Error ? error.message : String(error);
    this.logger.warn(`Could not refresh ${name} metrics: ${message}`);
  }

  private clearMetricError(name: string): void {
    this.metricErrors.delete(name);
  }
}
