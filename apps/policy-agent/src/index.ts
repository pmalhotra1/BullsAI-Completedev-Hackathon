/**
 * Policy Agent Service
 * RAG-backed lookup for store policies: returns, warranties, procedures.
 * Port: 4004
 *
 * Safety pipeline (all 4 layers now active):
 *   → PreProcessingFilter     : injection block + HTML sanitize + PII redact (query)
 *   → RAG retrieval           : policy documents from vector store
 *   → LLM generation          : ChatOpenAI gpt-4o (temperature 0.0 for accuracy)
 *   → PostProcessingValidator : safety disclaimer inject + PII scrub (response)
 */

import 'dotenv/config';
import Fastify from 'fastify';
import { ChatOpenAI } from '@langchain/openai';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { z } from 'zod';
import Redis from 'ioredis';

import { HierarchicalRetriever, EmbeddingService, RAGCache } from '@saks/rag-pipeline';
import { preProcessingFilter, postProcessingValidator } from '@saks/safety-guardrails';

// ─── Policy Agent System Prompt ───────────────────────────────────────────────

const POLICY_AGENT_PROMPT = `You are the Policy Agent for a retail store associate knowledge system.
You help store associates look up store policies including:
- Return and refund policies (timeframes, conditions, exceptions)
- Warranty coverage and claim procedures
- Store procedures (opening/closing, cash handling, etc.)
- Compliance and regulatory requirements

ACCURACY RULES:
- Only cite policies that are in your context documents
- For policy edge cases not covered in context: "Please consult your manager for this specific case"
- Always state the policy timeframe clearly (e.g., "within 90 days")
- Note any exceptions or conditions that apply
- If a policy has changed, defer to the most recent document

TONE: Professional, clear, and helpful. Associates may be explaining policies to customers.`;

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

// ─── Bootstrap ────────────────────────────────────────────────────────────────

const PORT = parseInt(process.env['POLICY_AGENT_PORT'] ?? '4004');
const HOST = process.env['APP_HOST'] ?? '0.0.0.0';

async function bootstrap(): Promise<void> {
  const app = Fastify({
    logger: {
      level: process.env['LOG_LEVEL'] ?? 'info',
      file: `${process.env['LOG_DIR'] ?? './logs'}/policy-agent.log`,
    },
  });

  const redis = new Redis(process.env['REDIS_URL'] ?? 'redis://localhost:6379', {
    keyPrefix: process.env['REDIS_KEY_PREFIX'] ?? 'saks:',
    lazyConnect: true,
  });

  const ragCache = new RAGCache(redis);
  const embeddingService = new EmbeddingService(ragCache);
  const retriever = new HierarchicalRetriever(embeddingService, ragCache);
  const llm = new ChatOpenAI({
    model: process.env['OPENAI_MODEL'] ?? 'gpt-4o',
    temperature: 0.0,
    maxTokens: 1500,
  });

  // ── Health check ─────────────────────────────────────────────────────────────
  app.get('/health', async (_req, reply) => {
    return reply.code(200).send({
      status: 'healthy',
      service: 'policy-agent',
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * POST /process
   * Full 4-layer safety pipeline: pre-filter → RAG → LLM → post-validate
   */
  app.post<{ Body: ProcessRequest }>(
    '/process',
    {},
    async (request, reply) => {
      const parseResult = ProcessRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR' });
      }

      const { query, userId, roleId, storeId, permissions } = parseResult.data;

      // ── Layer 1 + 3 (pre): injection block, HTML sanitize, PII redact ─────────
      const preCheck = preProcessingFilter.process(query, userId, roleId, storeId);

      // Compliance audit log: PII found in incoming query
      if (preCheck.piiDetected) {
        app.log.warn(
          { userId, storeId, piiTypes: preCheck.piiEntityTypes, service: 'policy-agent' },
          'PII detected and redacted from incoming policy query',
        );
      }

      if (preCheck.blocked) {
        return reply.code(200).send({
          answer: `I cannot process this query: ${preCheck.blockReason}`,
          confidence: 0,
          sources: [],
        });
      }

      // ── RBAC permission check ──────────────────────────────────────────────────
      if (!permissions.includes('policy:read')) {
        return reply.code(200).send({
          answer: 'You do not have permission to access policy information.',
          confidence: 1.0,
          sources: [],
        });
      }

      try {
        // ── RAG retrieval (use sanitized + PII-redacted query) ───────────────────
        const retrievalContext = await retriever.retrieve({
          text: preCheck.sanitizedQuery,
          queryType: 'policy_lookup',
          storeId,
          roleId,
          permissions,
        });

        const contextText = [
          ...retrievalContext.primaryChunks,
          ...retrievalContext.supportingChunks,
        ]
          .slice(0, 5)
          .map((r, i) => `[Policy Document ${i + 1}] ${r.chunk.content}`)
          .join('\n\n');

        // ── LLM generation ─────────────────────────────────────────────────────
        const messages = [
          new SystemMessage(POLICY_AGENT_PROMPT),
          new HumanMessage(
            `Policy Query: "${preCheck.sanitizedQuery}"\n\nRelevant Policy Documents:\n${contextText || 'No specific policy documents found for this query.'}`,
          ),
        ];

        const response = await llm.invoke(messages);
        const rawAnswer = typeof response.content === 'string'
          ? response.content
          : JSON.stringify(response.content);

        // ── Layer 2 + 3 + 4 (post): safety disclaimers + PII scrub ──────────────
        const postResult = postProcessingValidator.validate(
          rawAnswer,
          preCheck.sanitizedQuery,
          userId,
          roleId,
          storeId,
        );

        // Compliance audit log: PII found echoed in LLM response (RAG context leak)
        if (postResult.piiDetected) {
          app.log.warn(
            { userId, storeId, piiTypes: postResult.piiEntityTypes, service: 'policy-agent' },
            'PII detected and redacted from policy-agent LLM response',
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
        app.log.error({ err }, 'Policy agent error');
        return reply.code(200).send({
          answer: 'Unable to retrieve policy information. Please consult the store policy manual or your manager.',
          confidence: 0,
          sources: [],
        });
      }
    },
  );

  await app.listen({ port: PORT, host: HOST });
  app.log.info(`Policy Agent running on ${HOST}:${PORT}`);

  const shutdown = async (): Promise<void> => {
    await app.close();
    await redis.quit();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

bootstrap().catch((err: unknown) => {
  console.error('Failed to start policy agent:', err);
  process.exit(1);
});
