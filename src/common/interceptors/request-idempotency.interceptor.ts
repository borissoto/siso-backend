import {
  BadRequestException,
  ConflictException,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
  ServiceUnavailableException,
  CallHandler,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { FastifyRequest } from 'fastify';
import { Observable, firstValueFrom, of } from 'rxjs';
import { RedisService } from '../../cache/redis.service';

interface RequestWithTenant extends FastifyRequest {
  tenant?: { miembroId: string };
}

interface CachedResponse {
  fingerprint: string;
  body: unknown;
}

const CACHE_TTL_SECONDS = 24 * 60 * 60;
const LOCK_TTL_SECONDS = 60;
const RELEASE_LOCK_SCRIPT =
  'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end';

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);

  constructor(private readonly redis: RedisService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<RequestWithTenant>();
    const idempotencyHeader = request.headers['idempotency-key'];
    const idempotencyKey = Array.isArray(idempotencyHeader)
      ? idempotencyHeader.length === 1
        ? idempotencyHeader[0]
        : undefined
      : idempotencyHeader;

    if (!idempotencyKey || idempotencyKey.length > 200) {
      throw new BadRequestException(
        'Idempotency-Key header is required and must be at most 200 characters',
      );
    }

    const actorId = request.tenant?.miembroId ?? 'anonymous';
    const scope = `${actorId}:${request.method}:${request.url}:${idempotencyKey}`;
    const cacheKey = `idempotency:v1:${createHash('sha256').update(scope).digest('hex')}`;
    const lockKey = `${cacheKey}:lock`;
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(request.body ?? null))
      .digest('hex');

    return new Observable((subscriber) => {
      void this.run(next, cacheKey, lockKey, fingerprint).then(
        (body) => {
          subscriber.next(body);
          subscriber.complete();
        },
        (error: unknown) => subscriber.error(error),
      );
    });
  }

  private async run(
    next: CallHandler,
    cacheKey: string,
    lockKey: string,
    fingerprint: string,
  ): Promise<unknown> {
    const client = this.redis.client;
    let cached: string | null;
    try {
      cached = await client.get(cacheKey);
    } catch (error) {
      this.logger.error(
        `Redis unavailable for idempotency lookup: ${this.errorMessage(error)}`,
      );
      throw new ServiceUnavailableException(
        'Idempotency storage is unavailable',
      );
    }

    if (cached) return this.readCached(cached, fingerprint);

    const lockToken = randomUUID();
    let lockResult: string | null;
    try {
      lockResult = await client.set(
        lockKey,
        lockToken,
        'EX',
        LOCK_TTL_SECONDS,
        'NX',
      );
    } catch (error) {
      this.logger.error(
        `Redis unavailable for idempotency lock: ${this.errorMessage(error)}`,
      );
      throw new ServiceUnavailableException(
        'Idempotency storage is unavailable',
      );
    }

    if (lockResult !== 'OK') {
      const completed = await client.get(cacheKey).catch(() => null);
      if (completed) return this.readCached(completed, fingerprint);
      throw new ConflictException(
        'A request with this Idempotency-Key is already in progress',
      );
    }

    try {
      const body = await firstValueFrom(next.handle());
      try {
        const response: CachedResponse = { fingerprint, body };
        await client.set(
          cacheKey,
          JSON.stringify(response),
          'EX',
          CACHE_TTL_SECONDS,
        );
      } catch (error) {
        this.logger.error(
          `Could not cache idempotent response: ${this.errorMessage(error)}`,
        );
      }
      return body;
    } finally {
      await client
        .eval(RELEASE_LOCK_SCRIPT, 1, lockKey, lockToken)
        .catch((error: unknown) => {
          this.logger.warn(
            `Could not release idempotency lock: ${this.errorMessage(error)}`,
          );
        });
    }
  }

  private readCached(serialized: string, fingerprint: string): unknown {
    let cached: CachedResponse;
    try {
      cached = JSON.parse(serialized) as CachedResponse;
    } catch {
      throw new ServiceUnavailableException(
        'Cached idempotency response is invalid',
      );
    }
    if (cached.fingerprint !== fingerprint) {
      throw new ConflictException(
        'Idempotency-Key was already used with a different request body',
      );
    }
    return cached.body;
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
