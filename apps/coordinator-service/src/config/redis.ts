/**
 * Redis Client for Coordinator Service
 */

import Redis from 'ioredis';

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
    console.error('[Redis Coordinator] Error:', err.message);
  });

  return redisClient;
}

export async function closeRedis(): Promise<void> {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
  }
}
