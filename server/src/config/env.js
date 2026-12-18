import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: new URL('../../.env', import.meta.url), quiet: true });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  MONGODB_URI: z.string().optional(),
  MONGODB_TEST_URI: z.string().optional(),
  JWT_SECRET: z
    .string({ error: 'JWT_SECRET is required' })
    .min(32, { error: 'JWT_SECRET must be at least 32 characters' }),
  JWT_EXPIRES_IN: z.string().min(1).default('12h'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  RATE_LIMIT_PUBLIC_JOIN_MAX: z.coerce.number().int().positive().default(10),
  RATE_LIMIT_AUTH_MAX: z.coerce.number().int().positive().default(20),
  RATE_LIMIT_SOCKET_MAX: z.coerce.number().int().positive().default(30),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0)
});

/**
 * Validates environment variables and fails fast on missing/weak required config.
 */
export function loadEnv(rawEnv = process.env) {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const flattened = z.flattenError(parsed.error);
    throw new Error(`Invalid environment configuration: ${JSON.stringify(flattened.fieldErrors)}`);
  }

  const data = parsed.data;
  if (data.NODE_ENV !== 'test' && !data.MONGODB_URI) {
    throw new Error('Invalid environment configuration: MONGODB_URI is required');
  }

  if (data.NODE_ENV === 'production') {
    if (typeof rawEnv.CORS_ORIGIN !== 'string' || !rawEnv.CORS_ORIGIN.trim()) {
      throw new Error('Invalid environment configuration: CORS_ORIGIN is required in production');
    }
    if (data.JWT_SECRET === 'replace-with-a-long-random-secret') {
      throw new Error('Invalid environment configuration: JWT_SECRET must not use the example placeholder in production');
    }
  }

  const allowedOrigins = data.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (allowedOrigins.length === 0) {
    throw new Error('Invalid environment configuration: CORS_ORIGIN must include at least one origin');
  }

  return Object.freeze({
    ...data,
    allowedOrigins
  });
}

export const env = loadEnv();
