/**
 * Embedding Service
 * Generates vector embeddings using OpenAI text-embedding-3-large.
 * Supports batch processing (1000+ chunks), caching in Redis,
 * and quality validation.
 */

import OpenAI from 'openai';
import type { EnhancedChunk } from '../chunking/chunking-engine.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface EmbeddingResult {
  chunkId: string;
  documentId: string;
  embedding: number[];
  dimensions: number;
  model: string;
  tokenCount: number;
}

export interface BatchEmbeddingOptions {
  batchSize?: number;        // Default 100 chunks per API call
  maxRetries?: number;
  delayBetweenBatchesMs?: number;
  onProgress?: (done: number, total: number) => void;
}

// ─── Embedding Cache Interface ────────────────────────────────────────────────

export interface EmbeddingCache {
  get(key: string): Promise<number[] | null>;
  set(key: string, embedding: number[], ttlSeconds: number): Promise<void>;
}

// ─── Embedding Service ────────────────────────────────────────────────────────

export class EmbeddingService {
  private readonly client: OpenAI;
  private readonly model: string;
  private readonly dimensions = 3072; // text-embedding-3-large default
  private readonly cache: EmbeddingCache | null;

  // Cache TTL: 24 hours for embeddings (stable content)
  private readonly CACHE_TTL = 86_400;

  constructor(cache?: EmbeddingCache) {
    this.client = new OpenAI({
      apiKey: process.env['OPENAI_API_KEY'],
    });
    this.model = process.env['OPENAI_EMBEDDING_MODEL'] ?? 'text-embedding-3-large';
    this.cache = cache ?? null;
  }

  /**
   * Generate embedding for a single text string.
   * Checks cache first, falls back to API.
   */
  async generateEmbedding(text: string): Promise<number[]> {
    const cacheKey = this.cacheKey(text);

    // Check L2 embedding cache
    if (this.cache) {
      const cached = await this.cache.get(cacheKey);
      if (cached) return cached;
    }

    const response = await this.client.embeddings.create({
      model: this.model,
      input: this.preprocessText(text),
      dimensions: this.dimensions,
    });

    const embedding = response.data[0]?.embedding ?? [];

    // Validate embedding quality
    if (!this.validateEmbedding(embedding)) {
      throw new Error(`Invalid embedding generated for text: ${text.slice(0, 50)}`);
    }

    // Cache for 24 hours
    if (this.cache && embedding.length > 0) {
      await this.cache.set(cacheKey, embedding, this.CACHE_TTL);
    }

    return embedding;
  }

  /**
   * Batch process chunks in parallel batches.
   * Respects API rate limits with configurable batch size and delays.
   */
  async batchGenerateEmbeddings(
    chunks: EnhancedChunk[],
    options: BatchEmbeddingOptions = {},
  ): Promise<EmbeddingResult[]> {
    const {
      batchSize = 100,
      maxRetries = 3,
      delayBetweenBatchesMs = 200,
      onProgress,
    } = options;

    const results: EmbeddingResult[] = [];
    const batches = this.createBatches(chunks, batchSize);
    let processed = 0;

    for (const batch of batches) {
      const batchResults = await this.processBatchWithRetry(batch, maxRetries);
      results.push(...batchResults);
      processed += batch.length;

      onProgress?.(processed, chunks.length);

      // Rate-limit delay between batches
      if (delayBetweenBatchesMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayBetweenBatchesMs));
      }
    }

    return results;
  }

  /**
   * Generate query embedding for retrieval (no caching for queries).
   */
  async generateQueryEmbedding(queryText: string): Promise<number[]> {
    const response = await this.client.embeddings.create({
      model: this.model,
      input: this.preprocessText(queryText),
      dimensions: this.dimensions,
    });

    return response.data[0]?.embedding ?? [];
  }

  // ─── Private Helpers ────────────────────────────────────────────────────────

  private async processBatchWithRetry(
    batch: EnhancedChunk[],
    maxRetries: number,
  ): Promise<EmbeddingResult[]> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        return await this.processBatch(batch);
      } catch (err: unknown) {
        lastError = err instanceof Error ? err : new Error(String(err));

        // Exponential backoff for rate limits
        if (attempt < maxRetries - 1) {
          await new Promise((resolve) => setTimeout(resolve, Math.pow(2, attempt) * 1000));
        }
      }
    }

    throw lastError ?? new Error('Batch embedding failed after retries');
  }

  private async processBatch(batch: EnhancedChunk[]): Promise<EmbeddingResult[]> {
    // Check cache for each chunk
    const results: EmbeddingResult[] = [];
    const needsEmbedding: EnhancedChunk[] = [];

    if (this.cache) {
      for (const chunk of batch) {
        const cached = await this.cache.get(this.cacheKey(chunk.content));
        if (cached) {
          results.push({
            chunkId: chunk.id,
            documentId: chunk.documentId,
            embedding: cached,
            dimensions: cached.length,
            model: this.model,
            tokenCount: chunk.tokenEstimate,
          });
        } else {
          needsEmbedding.push(chunk);
        }
      }
    } else {
      needsEmbedding.push(...batch);
    }

    if (needsEmbedding.length === 0) return results;

    // Batch API call for uncached chunks
    const inputs = needsEmbedding.map((c) => this.preprocessText(c.content));
    const response = await this.client.embeddings.create({
      model: this.model,
      input: inputs,
      dimensions: this.dimensions,
    });

    for (let i = 0; i < needsEmbedding.length; i++) {
      const chunk = needsEmbedding[i];
      const embeddingData = response.data[i];

      if (!chunk || !embeddingData) continue;

      const embedding = embeddingData.embedding;

      // Cache result
      if (this.cache) {
        await this.cache.set(this.cacheKey(chunk.content), embedding, this.CACHE_TTL);
      }

      results.push({
        chunkId: chunk.id,
        documentId: chunk.documentId,
        embedding,
        dimensions: embedding.length,
        model: this.model,
        tokenCount: chunk.tokenEstimate,
      });
    }

    return results;
  }

  private createBatches<T>(items: T[], size: number): T[][] {
    const batches: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
      batches.push(items.slice(i, i + size));
    }
    return batches;
  }

  /**
   * Preprocess text: trim whitespace, remove excessive newlines, cap length.
   * OpenAI text-embedding-3-large supports up to 8191 tokens.
   */
  private preprocessText(text: string): string {
    return text
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 8000 * 4); // ~8000 tokens max
  }

  /**
   * Validate embedding: must be non-empty and contain finite numbers.
   */
  private validateEmbedding(embedding: number[]): boolean {
    if (embedding.length === 0) return false;
    return embedding.every((v) => Number.isFinite(v));
  }

  /**
   * Create cache key for embedding lookup (hash-like from content).
   */
  private cacheKey(content: string): string {
    // Simple hash using content slice + length (avoid full content in key)
    const slug = content.slice(0, 100).replace(/\s+/g, '_');
    return `emb:${this.model}:${content.length}:${slug}`;
  }
}
