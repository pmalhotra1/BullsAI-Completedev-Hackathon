/**
 * Ingestion Worker Service
 * Kafka consumer for offline document ingestion pipeline.
 * Processes documents → classifies → chunks → embeds → indexes in Pinecone.
 * Throughput target: 10,000 documents/hour.
 */

import 'dotenv/config';
import { Kafka, Consumer, EachMessagePayload } from 'kafkajs';
import { Pinecone } from '@pinecone-database/pinecone';
import Redis from 'ioredis';

import {
  DocumentClassifier,
  ChunkingEngine,
  EmbeddingService,
  RAGCache,
  type RawDocument,
} from '@saks/rag-pipeline';

// ─── Kafka Topics ──────────────────────────────────────────────────────────────

const TOPICS = {
  DOCUMENT_INGEST: 'saks.documents.ingest',
  DOCUMENT_PROCESSED: 'saks.documents.processed',
  DOCUMENT_FAILED: 'saks.documents.failed',
} as const;

// ─── Ingestion Message Types ──────────────────────────────────────────────────

interface IngestMessage {
  documentId: string;
  filename: string;
  mimeType: string;
  content: string; // Base64 encoded for binary, plain text otherwise
  url?: string;
  storeId?: string;
  sourceSystem: string;
  priority: 'high' | 'normal' | 'low';
  metadata?: Record<string, unknown>;
}

interface ProcessedMessage {
  documentId: string;
  chunkCount: number;
  documentType: string;
  processingTimeMs: number;
  embeddingCount: number;
  indexedAt: string;
}

// ─── Ingestion Worker ─────────────────────────────────────────────────────────

class IngestionWorker {
  private consumer: Consumer;
  private pinecone: Pinecone;
  private redis: Redis;
  private classifier: DocumentClassifier;
  private chunkingEngine: ChunkingEngine;
  private embeddingService: EmbeddingService;

  // Batch size for parallel processing
  private readonly BATCH_SIZE = 50;
  private isRunning = false;
  private processedCount = 0;
  private errorCount = 0;

  constructor() {
    // Kafka consumer setup
    const kafka = new Kafka({
      clientId: process.env['KAFKA_CLIENT_ID'] ?? 'saks-ingestion-worker',
      brokers: (process.env['KAFKA_BROKERS'] ?? 'localhost:9092').split(','),
    });

    this.consumer = kafka.consumer({
      groupId: `${process.env['KAFKA_GROUP_ID'] ?? 'saks-consumer'}-ingestion`,
    });

    // Pinecone for vector indexing
    this.pinecone = new Pinecone({
      apiKey: process.env['PINECONE_API_KEY'] ?? '',
    });

    // Redis for embedding cache
    this.redis = new Redis(process.env['REDIS_URL'] ?? 'redis://localhost:6379', {
      keyPrefix: process.env['REDIS_KEY_PREFIX'] ?? 'saks:',
      lazyConnect: true,
    });

    const ragCache = new RAGCache(this.redis);
    this.classifier = new DocumentClassifier();
    this.chunkingEngine = new ChunkingEngine();
    this.embeddingService = new EmbeddingService(ragCache);
  }

  async start(): Promise<void> {
    console.log('[IngestionWorker] Starting...');

    await this.consumer.connect();
    await this.consumer.subscribe({
      topics: [TOPICS.DOCUMENT_INGEST],
      fromBeginning: false,
    });

    this.isRunning = true;

    await this.consumer.run({
      eachBatchAutoResolve: true,
      eachMessage: async (payload: EachMessagePayload) => {
        await this.processMessage(payload);
      },
    });

    console.log('[IngestionWorker] Consuming from:', TOPICS.DOCUMENT_INGEST);

    // Log throughput metrics every minute
    setInterval(() => {
      console.log(
        `[IngestionWorker] Metrics: processed=${this.processedCount}, errors=${this.errorCount}, rate=${Math.round(this.processedCount / 60)}/min`,
      );
      this.processedCount = 0;
      this.errorCount = 0;
    }, 60_000);
  }

  private async processMessage(payload: EachMessagePayload): Promise<void> {
    const { topic, partition, message } = payload;
    const startTime = Date.now();

    if (!message.value) return;

    let ingestMsg: IngestMessage;
    try {
      ingestMsg = JSON.parse(message.value.toString()) as IngestMessage;
    } catch {
      console.error('[IngestionWorker] Failed to parse message');
      this.errorCount++;
      return;
    }

    try {
      await this.processDocument(ingestMsg, startTime);
      this.processedCount++;
    } catch (err: unknown) {
      console.error(`[IngestionWorker] Failed to process doc ${ingestMsg.documentId}:`, err);
      this.errorCount++;

      // Publish to failed topic for retry logic
      await this.publishFailed(ingestMsg, err instanceof Error ? err.message : 'Unknown error');
    }
  }

  /**
   * Core processing pipeline for a single document:
   * 1. Classify → 2. Chunk → 3. Embed → 4. Index in Pinecone
   */
  private async processDocument(
    msg: IngestMessage,
    startTime: number,
  ): Promise<void> {
    const rawDoc: RawDocument = {
      id: msg.documentId,
      filename: msg.filename,
      mimeType: msg.mimeType,
      content: msg.content,
      url: msg.url,
      metadata: msg.metadata,
    };

    // Step 1: Classify document
    const classification = this.classifier.classify(rawDoc);
    console.log(
      `[IngestionWorker] Doc ${msg.documentId}: type=${classification.documentType}, confidence=${classification.confidence.toFixed(2)}`,
    );

    // Step 2: Chunk with type-specific config
    const textContent = typeof rawDoc.content === 'string'
      ? rawDoc.content
      : rawDoc.content.toString('utf-8');

    const chunks = this.chunkingEngine.chunk(
      msg.documentId,
      textContent,
      classification.documentType,
    );

    console.log(`[IngestionWorker] Doc ${msg.documentId}: ${chunks.length} chunks created`);

    if (chunks.length === 0) {
      console.warn(`[IngestionWorker] No chunks created for doc ${msg.documentId}`);
      return;
    }

    // Step 3: Generate embeddings in batches
    const embeddingResults = await this.embeddingService.batchGenerateEmbeddings(chunks, {
      batchSize: this.BATCH_SIZE,
      onProgress: (done, total) => {
        if (done % 100 === 0) {
          console.log(`[IngestionWorker] Embedding ${msg.documentId}: ${done}/${total}`);
        }
      },
    });

    // Step 4: Index in Pinecone
    await this.indexInPinecone(msg, classification, chunks, embeddingResults);

    const processingTimeMs = Date.now() - startTime;
    console.log(
      `[IngestionWorker] Doc ${msg.documentId} processed in ${processingTimeMs}ms: ${chunks.length} chunks, ${embeddingResults.length} vectors`,
    );

    // Publish success event
    await this.publishProcessed({
      documentId: msg.documentId,
      chunkCount: chunks.length,
      documentType: classification.documentType,
      processingTimeMs,
      embeddingCount: embeddingResults.length,
      indexedAt: new Date().toISOString(),
    });
  }

  private async indexInPinecone(
    msg: IngestMessage,
    classification: ReturnType<DocumentClassifier['classify']>,
    chunks: ReturnType<ChunkingEngine['chunk']>,
    embeddings: Awaited<ReturnType<EmbeddingService['batchGenerateEmbeddings']>>,
  ): Promise<void> {
    const indexName = process.env['PINECONE_INDEX_NAME'] ?? 'store-associate-index';
    const index = this.pinecone.Index(indexName);

    // Build Pinecone vectors with metadata
    const vectors = embeddings.map((emb) => {
      const chunk = chunks.find((c) => c.id === emb.chunkId);
      return {
        id: emb.chunkId,
        values: emb.embedding,
        metadata: {
          documentId: msg.documentId,
          documentType: classification.documentType,
          content: chunk?.content.slice(0, 1000) ?? '', // Pinecone metadata limit
          section: chunk?.metadata.section ?? '',
          chunkIndex: emb.chunkId.split('-').pop() ?? '0',
          safetyFlags: chunk?.safetyFlags.join(',') ?? '',
          keywords: chunk?.keywords.join(',') ?? '',
          storeId: msg.storeId ?? '',
          sourceSystem: msg.sourceSystem,
          skuIds: classification.metadata.skuIds.join(','),
          brands: classification.metadata.brands.join(','),
          safetyLevel: classification.metadata.safetyLevel,
        },
      };
    });

    // Upsert in batches of 100 (Pinecone limit)
    const batchSize = 100;
    for (let i = 0; i < vectors.length; i += batchSize) {
      const batch = vectors.slice(i, i + batchSize);
      await index.upsert(batch);
    }
  }

  private async publishProcessed(msg: ProcessedMessage): Promise<void> {
    // In production, would use Kafka producer
    await this.redis.lpush('ingestion:processed', JSON.stringify(msg));
    await this.redis.ltrim('ingestion:processed', 0, 9999); // Keep last 10K
  }

  private async publishFailed(msg: IngestMessage, error: string): Promise<void> {
    await this.redis.lpush(
      'ingestion:failed',
      JSON.stringify({ ...msg, error, failedAt: new Date().toISOString() }),
    );
  }

  async stop(): Promise<void> {
    this.isRunning = false;
    await this.consumer.disconnect();
    await this.redis.quit();
    console.log('[IngestionWorker] Stopped gracefully');
  }
}

// ─── Entry Point ──────────────────────────────────────────────────────────────

const worker = new IngestionWorker();

worker.start().catch((err: unknown) => {
  console.error('[IngestionWorker] Fatal error:', err);
  process.exit(1);
});

process.on('SIGTERM', () => { void worker.stop().then(() => process.exit(0)); });
process.on('SIGINT', () => { void worker.stop().then(() => process.exit(0)); });
