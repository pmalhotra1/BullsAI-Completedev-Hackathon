/**
 * Database Connection Configuration
 * PostgreSQL pool and Redis client setup with health checks
 */

import { Pool } from 'pg';
import Redis from 'ioredis';

// ─── PostgreSQL Connection ────────────────────────────────────────────────────

let pgPool: Pool | null = null;

export function createPgPool(): Pool {
  if (pgPool) return pgPool;

  pgPool = new Pool({
    connectionString: process.env['DATABASE_URL'],
    min: parseInt(process.env['DATABASE_POOL_MIN'] ?? '2'),
    max: parseInt(process.env['DATABASE_POOL_MAX'] ?? '20'),
    ssl: process.env['DATABASE_SSL'] === 'true' ? { rejectUnauthorized: false } : false,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  pgPool.on('error', (err) => {
    console.error('[PG Pool] Unexpected error on idle client:', err.message);
  });

  return pgPool;
}

export async function checkPgHealth(): Promise<boolean> {
  const pool = createPgPool();
  try {
    const client = await pool.connect();
    await client.query('SELECT 1');
    client.release();
    return true;
  } catch {
    return false;
  }
}

// ─── Redis Connection ─────────────────────────────────────────────────────────

let redisClient: Redis | null = null;

export function createRedisClient(): Redis {
  if (redisClient) return redisClient;

  const url = process.env['REDIS_URL'] ?? 'redis://localhost:6379';
  const keyPrefix = process.env['REDIS_KEY_PREFIX'] ?? 'saks:';

  redisClient = new Redis(url, {
    password: process.env['REDIS_PASSWORD'] || undefined,
    keyPrefix,
    maxRetriesPerRequest: 3,
    retryStrategy: (times) => Math.min(times * 100, 3000),
    lazyConnect: true,
  });

  redisClient.on('error', (err) => {
    console.error('[Redis] Connection error:', err.message);
  });

  redisClient.on('connect', () => {
    console.warn('[Redis] Connected successfully');
  });

  return redisClient;
}

export async function checkRedisHealth(): Promise<boolean> {
  const client = createRedisClient();
  try {
    const result = await client.ping();
    return result === 'PONG';
  } catch {
    return false;
  }
}

// ─── Graceful Shutdown ────────────────────────────────────────────────────────

export async function closeConnections(): Promise<void> {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
  }
}
