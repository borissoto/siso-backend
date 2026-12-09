import { z } from 'zod';

const corsOriginsSchema = z.string().default('http://localhost:3000').superRefine((value, ctx) => {
  const origins = value.split(',').map((origin) => origin.trim());
  if (origins.some((origin) => !origin)) {
    ctx.addIssue({ code: 'custom', message: 'CORS_ORIGINS must contain comma-separated origins' });
    return;
  }

  for (const origin of origins) {
    try {
      const parsed = new URL(origin);
      if (
        !['http:', 'https:'].includes(parsed.protocol) ||
        parsed.origin !== origin ||
        parsed.username ||
        parsed.password
      ) {
        ctx.addIssue({ code: 'custom', message: `Invalid CORS origin: ${origin}` });
      }
    } catch {
      ctx.addIssue({ code: 'custom', message: `Invalid CORS origin: ${origin}` });
    }
  }
});

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1),
  DATABASE_READ_URL: z.string().url().optional(),
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN: z.string().default('15m'),
  CORS_ORIGINS: corsOriginsSchema,
  MINIO_ENDPOINT: z.string().default('localhost'),
  MINIO_PORT: z.coerce.number().int().positive().default(9000),
  MINIO_USE_SSL: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  MINIO_ACCESS_KEY: z.string().default('siso_minio'),
  MINIO_SECRET_KEY: z.string().min(8).default('change-this-minio-secret'),
  MINIO_BUCKET: z.string().default('siso-files'),
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  FCM_SERVICE_ACCOUNT_JSON: z.string().optional(),
  FABRIC_GATEWAY: z.string().optional(),
  FABRIC_CONNECTION_PROFILE_PATH: z.string().optional(),
  FABRIC_WALLET_PATH: z.string().optional(),
  FABRIC_IDENTITY: z.string().optional(),
  FABRIC_CHANNEL: z.string().optional(),
  FABRIC_CHAINCODE: z.string().optional(),
  LOG_LEVEL: z.string().default('info'),
});

export type Environment = z.infer<typeof environmentSchema>;

export function zodValidate(config: Record<string, unknown>): Environment {
  const result = environmentSchema.safeParse(config);
  if (!result.success) {
    throw new Error(`Invalid environment configuration: ${result.error.message}`);
  }
  return result.data;
}

export const validateEnvironment = zodValidate;