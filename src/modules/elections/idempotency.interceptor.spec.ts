import { BadRequestException, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { RedisService } from '../../cache/redis.service';
import { IdempotencyInterceptor } from './idempotency.interceptor';

function contextFor(
  headers: Record<string, string>,
  body: unknown,
): ExecutionContext {
  const request = {
    headers,
    body,
    method: 'POST',
    url: '/api/v1/elections/election-1/votes',
    tenant: { miembroId: 'member-1' },
  };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('IdempotencyInterceptor', () => {
  it('requires an Idempotency-Key header', () => {
    const redis = { client: {} } as unknown as RedisService;
    const interceptor = new IdempotencyInterceptor(redis);

    expect(() =>
      interceptor.intercept(contextFor({}, {}), { handle: () => of({}) }),
    ).toThrow(BadRequestException);
  });

  it('replays the cached response for the same key and payload', async () => {
    let cached: string | null = null;
    const client = {
      get: jest.fn(async () => cached),
      set: jest.fn(async (key: string, value: string) => {
        if (!key.endsWith(':lock')) cached = value;
        return 'OK';
      }),
      eval: jest.fn().mockResolvedValue(1),
    };
    const interceptor = new IdempotencyInterceptor({
      client,
    } as unknown as RedisService);
    const next = {
      handle: jest.fn(() => of({ votoId: 'vote-1', rvvCodigo: '000123' })),
    };
    const context = contextFor(
      { 'idempotency-key': 'request-123' },
      { mesaId: 'mesa-1' },
    );

    const first = await lastValueFrom(interceptor.intercept(context, next));
    const replay = await lastValueFrom(interceptor.intercept(context, next));

    expect(first).toEqual({ votoId: 'vote-1', rvvCodigo: '000123' });
    expect(replay).toEqual(first);
    expect(next.handle).toHaveBeenCalledTimes(1);
  });
});
