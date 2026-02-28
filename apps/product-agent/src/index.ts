/**
 * Product Agent Service
 * Handles product specification queries via RAG pipeline.
 * Role-based filtering: pricing/cost data gated by permission.
 * Port: 4001
 */

import 'dotenv/config';
import Fastify from 'fastify';
import { ChatOpenAI } from '@langchain/openai';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { z } from 'zod';
import Redis from 'ioredis';

import { HierarchicalRetriever, EmbeddingService, RAGCache } from '@saks/rag-pipeline';
import { preProcessingFilter, postProcessingValidator } from '@saks/safety-guardrails';

// ─── Request Schema ────────────────────────────────────────────────────────────

const ProcessRequestSchema = z.object({
  query: z.string().min(1).max(2000),
  userId: z.string(),
  roleId: z.string(),
  storeId: z.string(),
  sessionId: z.string(),
  permissions: z.array(z.string()),
  context: z.array(z.unknown()).optional().default([]),
});

type ProcessRequest = z.infer<typeof ProcessRequestSchema>;

// ─── Agent System Prompt ──────────────────────────────────────────────────────

const PRODUCT_AGENT_PROMPT = `You are the Product Information Agent for a retail store associate knowledge system.
You help store associates find accurate product information including:
- Product specifications, dimensions, materials
- SKU/model numbers and variants
- Product features and comparisons
- Where to find products in the store
- Basic compatibility information

ROLE-BASED RULES:
- If roleLevel < 3 (trainee/associate): Do NOT reveal pricing, margins, or supplier info
- If roleLevel >= 3 (senior associate+): You may share pricing information
- If roleLevel >= 5 (store manager+): You may share cost and supplier information

ACCURACY RULES:
- Only provide specifications that are in your context documents
- If you don't have the specific spec in context, say "Please check the product label or manufacturer website"
- Never fabricate model numbers, SKUs, or technical specifications
- For weight/load ratings: ALWAYS add "per manufacturer specifications" and recommend verifying

Always be helpful, concise, and accurate.`;

// ─── Product Agent Server ─────────────────────────────────────────────────────

const PORT = parseInt(process.env['PRODUCT_AGENT_PORT'] ?? '4001');
const HOST = process.env['APP_HOST'] ?? '0.0.0.0';

async function bootstrap(): Promise<void> {
  const app = Fastify({
    logger: {
      level: process.env['LOG_LEVEL'] ?? 'info',
      file: `${process.env['LOG_DIR'] ?? './logs'}/product-agent.log`,
    },
  });

  // Initialize RAG dependencies
  const redis = new Redis(process.env['REDIS_URL'] ?? 'redis://localhost:6379', {
    keyPrefix: process.env['REDIS_KEY_PREFIX'] ?? 'saks:',
    lazyConnect: true,
  });

  const ragCache = new RAGCache(redis);
  const embeddingService = new EmbeddingService(ragCache);
  const retriever = new HierarchicalRetriever(embeddingService, ragCache);
  const llm = new ChatOpenAI({
    model: process.env['OPENAI_MODEL'] ?? 'gpt-4o',
    temperature: 0.1,
    maxTokens: 2000,
  });

  // Health check
  app.get('/health', async (_req, reply) => {
    return reply.code(200).send({
      status: 'healthy',
      service: 'product-agent',
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * POST /process
   * Main handler: retrieves product context, generates role-filtered answer
   */
  app.post<{ Body: ProcessRequest }>(
    '/process',
    {},
    async (request, reply) => {
      const parseResult = ProcessRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', details: parseResult.error.flatten() });
      }

      const { query, userId, roleId, storeId, permissions } = parseResult.data;

      // Layer 1 + 3 (pre): injection block, HTML sanitize, PII redact
      const preCheck = preProcessingFilter.process(query, userId, roleId, storeId);

      // Compliance audit log: PII found in incoming query
      if (preCheck.piiDetected) {
        request.log.warn(
          { userId, storeId, piiTypes: preCheck.piiEntityTypes, service: 'product-agent' },
          'PII detected and redacted from incoming product query',
        );
      }

      if (preCheck.blocked) {
        return reply.code(200).send({
          answer: `I cannot process this query: ${preCheck.blockReason}`,
          confidence: 0,
          sources: [],
        });
      }

      // Determine role level from roleId
      const roleLevel = getRoleLevel(roleId);
      const canSeePricing = permissions.includes('product:pricing');
      const canSeeCosts = permissions.includes('product:cost_analysis');

      try {
        // RAG: Retrieve product context
        const retrievalContext = await retriever.retrieve({
          text: preCheck.sanitizedQuery,
          queryType: 'product_search',
          storeId,
          roleId,
          permissions,
        });

        // Build context string from retrieved chunks
        const contextText = [
          ...retrievalContext.primaryChunks,
          ...retrievalContext.supportingChunks,
        ]
          .slice(0, 5)
          .map((r, i) => `[Source ${i + 1}] ${r.chunk.content}`)
          .join('\n\n');

        // Role-aware instructions
        const roleInstructions = [
          !canSeePricing ? 'Do NOT include any pricing information in your response.' : '',
          !canSeeCosts ? 'Do NOT include cost or margin information.' : '',
        ].filter(Boolean).join('\n');

        // Build messages
        const messages = [
          new SystemMessage(PRODUCT_AGENT_PROMPT + (roleInstructions ? `\n\nCURRENT ROLE RESTRICTIONS:\n${roleInstructions}` : '')),
          new HumanMessage(
            `Query: "${preCheck.sanitizedQuery}"\n\nProduct Context:\n${contextText || 'No specific product context found in knowledge base.'}\n\nSafety Warnings: ${retrievalContext.safetyWarnings.join(', ') || 'None'}`,
          ),
        ];

        const response = await llm.invoke(messages);
        const rawAnswer = typeof response.content === 'string'
          ? response.content
          : JSON.stringify(response.content);

        // Layer 2 + 3 + 4 (post): safety disclaimers + PII scrub on response
        const postResult = postProcessingValidator.validate(
          rawAnswer,
          preCheck.sanitizedQuery,
          userId,
          roleId,
          storeId,
        );

        // Compliance audit log: PII echoed from RAG context in LLM response
        if (postResult.piiDetected) {
          request.log.warn(
            { userId, storeId, piiTypes: postResult.piiEntityTypes, service: 'product-agent' },
            'PII detected and redacted from product-agent LLM response',
          );
        }

        return reply.code(200).send({
          answer: postResult.validatedResponse,
          confidence: retrievalContext.confidence,
          sources: retrievalContext.primaryChunks.map((r) => ({
            documentId: r.chunk.documentId,
            content: r.chunk.content.slice(0, 300),
            score: r.score,
            documentType: r.chunk.metadata.documentType,
          })),
          safetyFlags: retrievalContext.safetyWarnings,
          cacheHit: retrievalContext.cacheHit,
          retrievalTimeMs: retrievalContext.retrievalTimeMs,
        });
      } catch (err: unknown) {
        app.log.error({ err }, 'Product agent processing error');
        return reply.code(200).send({
          answer:
            'I was unable to find specific product information for your query. ' +
            'Please check the product label, or ask your department manager for assistance.',
          confidence: 0,
          sources: [],
        });
      }
    },
  );

  await app.listen({ port: PORT, host: HOST });
  app.log.info(`Product Agent running on ${HOST}:${PORT}`);

  const shutdown = async (): Promise<void> => {
    await app.close();
    await redis.quit();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

// ─── Role Level Mapping ───────────────────────────────────────────────────────

function getRoleLevel(roleId: string): number {
  const levels: Record<string, number> = {
    trainee: 1,
    associate: 2,
    senior_associate: 3,
    department_manager: 4,
    store_manager: 5,
    regional_manager: 6,
    system_admin: 7,
  };
  return levels[roleId] ?? 1;
}

bootstrap().catch((err: unknown) => {
  console.error('Failed to start product agent:', err);
  process.exit(1);
});
