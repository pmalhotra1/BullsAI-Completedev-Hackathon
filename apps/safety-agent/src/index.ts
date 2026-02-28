/**
 * Safety Agent Service
 * Handles safety queries with full guardrails integration.
 * Publishes HITL escalations for critical safety queries.
 * Port: 4003
 */

import 'dotenv/config';
import Fastify from 'fastify';
import { ChatOpenAI } from '@langchain/openai';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { z } from 'zod';
import Redis from 'ioredis';

import { HierarchicalRetriever, EmbeddingService, RAGCache } from '@saks/rag-pipeline';
import {
  preProcessingFilter,
  postProcessingValidator,
  safetyRulesEngine,
} from '@saks/safety-guardrails';

// ─── Safety Agent System Prompt ───────────────────────────────────────────────

const SAFETY_AGENT_PROMPT = `You are the Safety Agent for a retail store associate knowledge system.
Your role is to provide accurate safety information to protect associates and customers.

ABSOLUTE RULES - NEVER VIOLATE:
1. NEVER provide specific load ratings or weight capacities without citing the manufacturer's official specifications
2. NEVER advise mixing chemicals — always tell the associate to check the SDS sheet
3. NEVER give DIY electrical advice for systems above 120V — require licensed electrician
4. NEVER minimize safety risks to be more helpful — accuracy > convenience
5. ALWAYS recommend PPE when discussing power tools, chemicals, or physical hazards

FOR SAFETY QUERIES:
- Cite the Safety Data Sheet (SDS) when available in context
- Reference OSHA standards when applicable
- For complex queries: provide basic safety info and escalate to safety specialist
- Include emergency procedures when relevant (call 911, evacuate, etc.)

RESPONSE FORMAT:
- Lead with the most critical safety information
- Use clear, simple language (associates may be in a hurry)
- Bold critical warnings
- Always end with: who to contact for further assistance`;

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

const PORT = parseInt(process.env['SAFETY_AGENT_PORT'] ?? '4003');
const HOST = process.env['APP_HOST'] ?? '0.0.0.0';

async function bootstrap(): Promise<void> {
  const app = Fastify({
    logger: {
      level: process.env['LOG_LEVEL'] ?? 'info',
      file: `${process.env['LOG_DIR'] ?? './logs'}/safety-agent.log`,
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
    temperature: 0.0, // Safety agent must be deterministic
    maxTokens: 1500,
  });

  app.get('/health', async (_req, reply) => {
    return reply.code(200).send({
      status: 'healthy',
      service: 'safety-agent',
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * POST /process
   * Safety query handler with full guardrails evaluation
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

      // Stage 1: Pre-processing safety check
      const preCheck = preProcessingFilter.process(query, userId, roleId, storeId);

      // Stage 2: Deep safety rule evaluation
      const safetyEval = safetyRulesEngine.evaluate(query, {
        userId,
        roleId,
        storeId,
      });

      // BLOCK: Dangerous chemical combinations, high-voltage DIY
      if (preCheck.blocked || safetyEval.overallAction === 'BLOCK') {
        const blockMessage = [
          `**⚠️ SAFETY ALERT**`,
          '',
          preCheck.blockReason ?? safetyEval.blockReason,
          '',
          ...safetyEval.disclaimers,
          '',
          'Please contact your department manager or safety officer immediately.',
        ].join('\n');

        // Publish escalation event
        await publishEscalation(redis, {
          type: 'safety_block',
          userId,
          storeId,
          query,
          severity: 'critical',
          triggeredRules: safetyEval.triggeredRules.map((r) => r.ruleId),
        });

        return reply.code(200).send({
          answer: blockMessage,
          confidence: 1.0,
          sources: [],
          safetyFlags: safetyEval.triggeredRules.map((r) => r.category),
          requiresEscalation: true,
        });
      }

      // ESCALATE: Requires human validation
      if (safetyEval.overallAction === 'ESCALATE') {
        await publishEscalation(redis, {
          type: 'safety_escalation',
          userId,
          storeId,
          query,
          severity: 'high',
          triggeredRules: safetyEval.triggeredRules.map((r) => r.ruleId),
        });

        // Still generate a response, but flag it for human review
        app.log.warn({ query, triggeredRules: safetyEval.triggeredRules }, 'Safety escalation triggered');
      }

      try {
        // RAG: Retrieve safety documents (SDS, safety sheets)
        const retrievalContext = await retriever.retrieve({
          text: preCheck.sanitizedQuery,
          queryType: 'safety_inquiry',
          storeId,
          roleId,
          permissions,
        });

        // Build context from safety documents
        const contextText = [
          ...retrievalContext.primaryChunks,
          ...retrievalContext.supportingChunks,
        ]
          .slice(0, 6)
          .map((r, i) => `[Safety Document ${i + 1}] ${r.chunk.content}`)
          .join('\n\n');

        // Build safety context message
        const safetyContext = safetyEval.triggeredRules.length > 0
          ? `\n\nSAFETY RULES TRIGGERED: ${safetyEval.triggeredRules.map((r) => `${r.ruleId}: ${r.message}`).join('; ')}`
          : '';

        const messages = [
          new SystemMessage(SAFETY_AGENT_PROMPT),
          new HumanMessage(
            `Safety Query: "${preCheck.sanitizedQuery}"${safetyContext}\n\nRetrieved Safety Documents:\n${contextText || 'No specific safety documents found. Provide general safety guidance.'}`,
          ),
        ];

        const response = await llm.invoke(messages);
        const rawAnswer = typeof response.content === 'string'
          ? response.content
          : JSON.stringify(response.content);

        // Post-processing: always add disclaimers for safety responses
        const postResult = postProcessingValidator.validate(rawAnswer, query, userId, roleId, storeId);

        // Add escalation notice if needed
        const finalAnswer = safetyEval.overallAction === 'ESCALATE'
          ? `${postResult.validatedResponse}\n\n_⚠️ This query has been flagged for safety expert review._`
          : postResult.validatedResponse;

        return reply.code(200).send({
          answer: finalAnswer,
          confidence: retrievalContext.confidence,
          sources: retrievalContext.primaryChunks.map((r) => ({
            documentId: r.chunk.documentId,
            content: r.chunk.content.slice(0, 300),
            score: r.score,
            documentType: r.chunk.metadata.documentType,
          })),
          safetyFlags: safetyEval.triggeredRules.map((r) => r.category),
          requiresEscalation: safetyEval.overallAction === 'ESCALATE',
          safetyScore: safetyEval.safetyScore,
        });
      } catch (err: unknown) {
        app.log.error({ err }, 'Safety agent processing error');

        const emergencyResponse =
          '⚠️ **IMPORTANT**: I am currently unable to retrieve specific safety information. ' +
          'For any safety-critical situation:\n' +
          '1. Stop work immediately if there is any risk\n' +
          '2. Consult the product Safety Data Sheet (SDS) at the safety station\n' +
          '3. Contact your department manager or safety officer\n' +
          '4. Call 911 for emergencies';

        return reply.code(200).send({
          answer: emergencyResponse,
          confidence: 0,
          sources: [],
        });
      }
    },
  );

  await app.listen({ port: PORT, host: HOST });
  app.log.info(`Safety Agent running on ${HOST}:${PORT}`);

  const shutdown = async (): Promise<void> => {
    await app.close();
    await redis.quit();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

// ─── Escalation Publisher ─────────────────────────────────────────────────────

async function publishEscalation(
  redis: Redis,
  event: {
    type: string;
    userId: string;
    storeId: string;
    query: string;
    severity: string;
    triggeredRules: string[];
  },
): Promise<void> {
  try {
    await redis.publish(
      `safety:escalation:${event.storeId}`,
      JSON.stringify({ ...event, timestamp: new Date().toISOString() }),
    );
  } catch (err) {
    console.error('[SafetyAgent] Failed to publish escalation:', err);
  }
}

bootstrap().catch((err: unknown) => {
  console.error('Failed to start safety agent:', err);
  process.exit(1);
});
