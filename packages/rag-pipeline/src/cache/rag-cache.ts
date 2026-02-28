/**
 * Multi-Layer RAG Cache
 * L1: Query result cache (1-hour TTL)
 * L2: Embedding cache (24-hour TTL)
 * L3: Retrieval result cache (6-hour TTL)
 *
 * All keys are prefixed per store for isolation.
 * Backed by Redis (ioredis).
 */

import Redis from 'ioredis';
import type { EmbeddingCache } from '../embeddings/embedding-service.js';
import type { EnhancedChunk } from '../chunking/chunking-engine.js';

// ─── Cache TTLs ───────────────────────────────────────────────────────────────

const TTL = {
  L1_QUERY: 3_600,       // 1 hour
  L2_EMBEDDING: 86_400,  // 24 hours
  L3_RESULT: 21_600,     // 6 hours
} as const;

// ─── Cache Metrics ─────────────────────────────────────────────────────────────

export interface CacheMetrics {
  l1HitRate: number;
  l2HitRate: number;
  l3HitRate: number;
  totalRequests: number;
}

// ─── RAG Cache ────────────────────────────────────────────────────────────────

export class RAGCache implements EmbeddingCache {
  private readonly redis: Redis;
  private readonly prefix: string;

  // In-memory hit/miss counters for metrics
  private counters = { l1Hit: 0, l1Miss: 0, l2Hit: 0, l2Miss: 0, l3Hit: 0, l3Miss: 0 };

  constructor(redis: Redis, storeId?: string) {
    this.redis = redis;
    this.prefix = storeId ? `rag:${storeId}:` : 'rag:';
  }

  // ─── L1: Query Cache ────────────────────────────────────────────────────────

  /**
   * Cache a complete query → chunks result.
   * Key: query text + store context hash.
   */
  async getQueryResult(queryKey: string): Promise<EnhancedChunk[] | null> {
    const raw = await this.redis.get(`${this.prefix}l1:${queryKey}`);
    if (raw) {
      this.counters.l1Hit++;
      return JSON.parse(raw) as EnhancedChunk[];
    }
    this.counters.l1Miss++;
    return null;
  }

  async setQueryResult(queryKey: string, chunks: EnhancedChunk[]): Promise<void> {
    await this.redis.setex(
      `${this.prefix}l1:${queryKey}`,
      TTL.L1_QUERY,
      JSON.stringify(chunks),
    );
  }

  /**
   * Invalidate all L1 entries for a document (when document is updated).
   */
  async invalidateQueryCache(documentId: string): Promise<void> {
    // Pattern-based delete — use SCAN to avoid blocking
    const pattern = `${this.prefix}l1:*`;
    let cursor = '0';
    do {
      const [nextCursor, keys] = await this.redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      cursor = nextCursor;
      if (keys.length > 0) {
        await this.redis.del(...keys);
      }
    } while (cursor !== '0');
  }

  // ─── L2: Embedding Cache (implements EmbeddingCache interface) ─────────────

  async get(key: string): Promise<number[] | null> {
    const raw = await this.redis.get(`${this.prefix}l2:${key}`);
    if (raw) {
      this.counters.l2Hit++;
      return JSON.parse(raw) as number[];
    }
    this.counters.l2Miss++;
    return null;
  }

  async set(key: string, embedding: number[], ttlSeconds = TTL.L2_EMBEDDING): Promise<void> {
    await this.redis.setex(
      `${this.prefix}l2:${key}`,
      ttlSeconds,
      JSON.stringify(embedding),
    );
  }

  // ─── L3: Retrieval Result Cache ─────────────────────────────────────────────

  /**
   * Cache full retrieval result (ranked chunks with scores).
   */
  async getRetrievalResult<T>(queryHash: string): Promise<T | null> {
    const raw = await this.redis.get(`${this.prefix}l3:${queryHash}`);
    if (raw) {
      this.counters.l3Hit++;
      return JSON.parse(raw) as T;
    }
    this.counters.l3Miss++;
    return null;
  }

  async setRetrievalResult<T>(queryHash: string, result: T): Promise<void> {
    await this.redis.setex(
      `${this.prefix}l3:${queryHash}`,
      TTL.L3_RESULT,
      JSON.stringify(result),
    );
  }

  // ─── Metrics ────────────────────────────────────────────────────────────────

  getMetrics(): CacheMetrics {
    const total = this.counters.l1Hit + this.counters.l1Miss;
    return {
      l1HitRate: total > 0 ? this.counters.l1Hit / total : 0,
      l2HitRate: (this.counters.l2Hit + this.counters.l2Miss) > 0
        ? this.counters.l2Hit / (this.counters.l2Hit + this.counters.l2Miss)
        : 0,
      l3HitRate: (this.counters.l3Hit + this.counters.l3Miss) > 0
        ? this.counters.l3Hit / (this.counters.l3Hit + this.counters.l3Miss)
        : 0,
      totalRequests: total,
    };
  }

  /**
   * Warm the cache by pre-loading embeddings for popular queries.
   */
  async warmQueryCache(popularQueries: string[]): Promise<void> {
    // Populate L1 keys as stubs — actual warming would pre-run retrieval
    console.log(`[RAGCache] Warming ${popularQueries.length} popular queries`);
  }
}
