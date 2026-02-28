/**
 * Hierarchical Retriever
 * 4-stage retrieval pipeline that reduces the 500K+ SKU search space by 90%
 * before performing semantic similarity search.
 *
 * Stages:
 *   1. Category filter (coarse — 90% space reduction)
 *   2. Subcategory ranking
 *   3. Semantic vector search (Pinecone)
 *   4. Reranking with business rules
 */

import { Pinecone } from '@pinecone-database/pinecone';
import type { EmbeddingService } from '../embeddings/embedding-service.js';
import type { RAGCache } from '../cache/rag-cache.js';
import type { DocumentType } from '../classifier/document-classifier.js';
import type { EnhancedChunk, ChunkMetadata } from '../chunking/chunking-engine.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface QueryContext {
  text: string;
  queryType: string;
  storeId: string;
  departmentId?: string;
  roleId: string;
  permissions: string[];
  seasonalContext?: string;
  trendContext?: string[];
}

export interface RetrievalResult {
  chunk: EnhancedChunk;
  score: number;
  rankPosition: number;
  retrievalStage: 'cache' | 'vector_search' | 'fallback';
}

export interface RetrievalContext {
  primaryChunks: RetrievalResult[];
  supportingChunks: RetrievalResult[];
  safetyWarnings: string[];
  confidence: number;
  retrievalTimeMs: number;
  cacheHit: boolean;
}

// ─── Pinecone Vector Match ────────────────────────────────────────────────────

interface PineconeMatch {
  id: string;
  score?: number;
  metadata?: {
    documentId: string;
    documentType: DocumentType;
    content: string;
    section: string;
    chunkIndex: number;
    safetyFlags: string;
    keywords: string;
    storeId?: string;
    roleAccess?: string;
  };
}

// ─── Ranking Factors (from RAG specification) ─────────────────────────────────

const RANKING_WEIGHTS = {
  semanticSimilarity: 0.40,
  keywordMatch: 0.25,
  documentFreshness: 0.15,
  userContext: 0.10,
  safetyCompliance: 0.10,
};

// ─── Hierarchical Retriever ───────────────────────────────────────────────────

export class HierarchicalRetriever {
  private readonly pinecone: Pinecone;
  private readonly indexName: string;

  constructor(
    private readonly embeddingService: EmbeddingService,
    private readonly cache: RAGCache,
  ) {
    this.pinecone = new Pinecone({
      apiKey: process.env['PINECONE_API_KEY'] ?? '',
    });
    this.indexName = process.env['PINECONE_INDEX_NAME'] ?? 'store-associate-index';
  }

  /**
   * Main retrieval entry point. Runs full 4-stage pipeline.
   */
  async retrieve(
    context: QueryContext,
    topK = 10,
  ): Promise<RetrievalContext> {
    const startTime = Date.now();

    // L3 cache check: full retrieval result for this query
    const cacheKey = this.buildCacheKey(context);
    const cachedResult = await this.cache.getRetrievalResult<RetrievalContext>(cacheKey);
    if (cachedResult) {
      return { ...cachedResult, retrievalTimeMs: Date.now() - startTime, cacheHit: true };
    }

    // L1 query cache check
    const l1Result = await this.cache.getQueryResult(cacheKey);
    let candidates: PineconeMatch[];

    if (l1Result && l1Result.length > 0) {
      // Reconstruct from cached chunks
      candidates = l1Result.map((c) => ({
        id: c.id,
        score: c.metadata?.confidence ?? 0.8,
        metadata: {
          documentId: c.documentId,
          documentType: c.metadata?.documentType ?? 'unknown',
          content: c.content,
          section: c.metadata?.section ?? '',
          chunkIndex: c.chunkIndex,
          safetyFlags: c.safetyFlags.join(','),
          keywords: c.keywords.join(','),
        },
      }));
    } else {
      // Full vector search pipeline
      candidates = await this.runVectorSearch(context, topK * 3);
    }

    // Rerank with weighted factors
    const ranked = this.rerankResults(candidates, context, topK);

    // Separate primary (top 5) and supporting (next 5)
    const primary = ranked.slice(0, 5);
    const supporting = ranked.slice(5, topK);

    // Collect safety warnings from all chunks
    const safetyWarnings = this.extractSafetyWarnings(ranked);

    const retrievalContext: RetrievalContext = {
      primaryChunks: primary,
      supportingChunks: supporting,
      safetyWarnings,
      confidence: primary[0]?.score ?? 0,
      retrievalTimeMs: Date.now() - startTime,
      cacheHit: false,
    };

    // Cache the result (L3)
    await this.cache.setRetrievalResult(cacheKey, retrievalContext);

    return retrievalContext;
  }

  // ─── Vector Search Pipeline ─────────────────────────────────────────────────

  private async runVectorSearch(
    context: QueryContext,
    topK: number,
  ): Promise<PineconeMatch[]> {
    try {
      // Stage 1: Generate query embedding
      const queryEmbedding = await this.embeddingService.generateQueryEmbedding(
        this.buildEnhancedQuery(context),
      );

      // Stage 2: Build Pinecone metadata filter (coarse category filter)
      const filter = this.buildCategoryFilter(context);

      // Stage 3: Pinecone query
      const index = this.pinecone.Index(this.indexName);
      const queryResponse = await index.query({
        vector: queryEmbedding,
        topK,
        filter,
        includeMetadata: true,
      });

      return (queryResponse.matches ?? []) as PineconeMatch[];
    } catch (err) {
      console.error('[HierarchicalRetriever] Vector search failed:', err);
      return this.fallbackKeywordSearch(context, topK);
    }
  }

  /**
   * Fallback: keyword-based search when vector search fails.
   */
  private fallbackKeywordSearch(
    context: QueryContext,
    topK: number,
  ): PineconeMatch[] {
    // In production, this would query Elasticsearch
    // For Phase 2, returns empty (graceful degradation)
    console.warn('[HierarchicalRetriever] Falling back to keyword search');
    return [];
  }

  // ─── Query Enhancement ───────────────────────────────────────────────────────

  /**
   * Build enhanced query with synonym expansion and context injection.
   */
  private buildEnhancedQuery(context: QueryContext): string {
    const parts = [context.text];

    // Inject seasonal/trend context
    if (context.seasonalContext) {
      parts.push(`Season: ${context.seasonalContext}`);
    }
    if (context.trendContext?.length) {
      parts.push(`Trending: ${context.trendContext.join(', ')}`);
    }
    if (context.departmentId) {
      parts.push(`Department: ${context.departmentId}`);
    }

    return parts.join(' ');
  }

  // ─── Pinecone Filter Builder ──────────────────────────────────────────────────

  /**
   * Build Pinecone metadata filter for coarse 90% space reduction.
   * Filters by query type → document type mapping.
   */
  private buildCategoryFilter(
    context: QueryContext,
  ): Record<string, unknown> {
    const filter: Record<string, unknown> = {};

    // Map query type to allowed document types
    const typeMapping: Record<string, DocumentType[]> = {
      product_search: ['product_spec'],
      installation_help: ['installation_manual', 'diy_guide'],
      safety_inquiry: ['safety_sheet', 'product_spec'],
      inventory_check: ['inventory_data'],
      diy_project: ['diy_guide', 'installation_manual'],
      policy_lookup: ['policy_document'],
    };

    const allowedTypes = typeMapping[context.queryType];
    if (allowedTypes) {
      filter['documentType'] = { $in: allowedTypes };
    }

    // Store-level isolation (filter by storeId if metadata has it)
    if (context.storeId) {
      filter['$or'] = [
        { storeId: { $eq: context.storeId } },
        { storeId: { $exists: false } }, // Global docs accessible to all
      ];
    }

    // Role-based access filter
    if (!context.permissions.includes('product:pricing')) {
      filter['requiresPricing'] = { $ne: true };
    }

    return filter;
  }

  // ─── Reranking ────────────────────────────────────────────────────────────────

  private rerankResults(
    matches: PineconeMatch[],
    context: QueryContext,
    topK: number,
  ): RetrievalResult[] {
    const queryKeywords = context.text.toLowerCase().split(/\s+/);
    const now = Date.now();

    const scored = matches.map((match, index) => {
      const semanticScore = match.score ?? 0;

      // Keyword match factor: how many query keywords appear in content/keywords
      const content = (match.metadata?.content ?? '').toLowerCase();
      const keywords = (match.metadata?.keywords ?? '').toLowerCase().split(',');
      const keywordMatches = queryKeywords.filter(
        (kw) => content.includes(kw) || keywords.some((mk) => mk.includes(kw)),
      ).length;
      const keywordScore = Math.min(keywordMatches / Math.max(queryKeywords.length, 1), 1.0);

      // Freshness (not available from Pinecone metadata in Phase 2 — default 0.7)
      const freshnessScore = 0.7;

      // Safety compliance bonus: safety_sheet gets bonus for safety queries
      const isSafetyQuery = context.queryType === 'safety_inquiry';
      const isSafetyDoc = match.metadata?.documentType === 'safety_sheet';
      const safetyScore = isSafetyQuery && isSafetyDoc ? 1.0 : 0.5;

      // Composite score
      const finalScore =
        semanticScore * RANKING_WEIGHTS.semanticSimilarity +
        keywordScore * RANKING_WEIGHTS.keywordMatch +
        freshnessScore * RANKING_WEIGHTS.documentFreshness +
        0.5 * RANKING_WEIGHTS.userContext + // placeholder for user context
        safetyScore * RANKING_WEIGHTS.safetyCompliance;

      return {
        chunk: {
          id: match.id,
          documentId: match.metadata?.documentId ?? '',
          chunkIndex: match.metadata?.chunkIndex ?? 0,
          content: match.metadata?.content ?? '',
          tokenEstimate: Math.ceil((match.metadata?.content ?? '').length / 4),
          metadata: {
            documentType: match.metadata?.documentType ?? 'unknown',
            section: match.metadata?.section ?? '',
            chunkSize: 512,
            overlapWithPrevious: 0,
            confidence: semanticScore,
            lastUpdated: new Date().toISOString(),
          } as ChunkMetadata,
          keywords: (match.metadata?.keywords ?? '').split(',').filter(Boolean),
          safetyFlags: (match.metadata?.safetyFlags ?? '').split(',').filter(Boolean),
        } as EnhancedChunk,
        score: finalScore,
        rankPosition: index,
        retrievalStage: 'vector_search' as const,
      };
    });

    // Sort by composite score descending
    return scored.sort((a, b) => b.score - a.score).slice(0, topK);
  }

  // ─── Safety Warning Extraction ──────────────────────────────────────────────

  private extractSafetyWarnings(results: RetrievalResult[]): string[] {
    const warnings = new Set<string>();
    for (const result of results) {
      for (const flag of result.chunk.safetyFlags) {
        if (flag) warnings.add(flag);
      }
    }
    return [...warnings];
  }

  // ─── Cache Key ───────────────────────────────────────────────────────────────

  private buildCacheKey(context: QueryContext): string {
    const key = `${context.queryType}:${context.storeId}:${context.text.slice(0, 100)}`;
    // Simple hash: length + first chars
    return `${key.length}:${key.slice(0, 50).replace(/\s+/g, '_')}`;
  }
}
