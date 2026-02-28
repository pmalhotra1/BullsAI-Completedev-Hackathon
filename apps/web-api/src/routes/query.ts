/**
 * Query Processing Routes
 * POST /api/v1/query - Submit a natural language query
 * GET  /api/v1/query/history - Get session query history
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { UserQuery, AgentResponse } from '@saks/shared-types';
import { piiDetector } from '@saks/rbac-engine';

import { authenticate } from '../middleware/auth.js';
import { detectRequestPII, validateStoreAccess } from '../middleware/rbac.js';
import { createPgPool, createRedisClient } from '../config/database.js';

// ─── Schema Validation ────────────────────────────────────────────────────────

const QueryRequestSchema = z.object({
  text: z.string().min(1).max(2000),
  modality: z.enum(['text', 'voice', 'image']).default('text'),
  productId: z.string().optional(),
  sessionId: z.string().optional(),
  storeContext: z
    .object({
      departmentId: z.string().optional(),
      departmentName: z.string().optional(),
      aisleNumber: z.string().optional(),
      bayNumber: z.string().optional(),
      weatherContext: z
        .object({
          condition: z.enum(['sunny', 'rainy', 'snowy', 'stormy', 'windy', 'hot', 'cold']),
          temperatureFahrenheit: z.number().optional(),
          season: z.enum(['spring', 'summer', 'fall', 'winter']),
          forecastHighlights: z.array(z.string()).optional(),
        })
        .optional(),
      regionContext: z
        .object({
          regionId: z.string(),
          regionName: z.string(),
          state: z.string(),
          country: z.string(),
          locale: z.string(),
          topCategories: z.array(z.string()).optional(),
        })
        .optional(),
      trendContext: z
        .object({
          trendingCategories: z.array(z.string()).optional(),
          seasonalDemand: z.array(z.string()).optional(),
          promotionalEvents: z.array(z.string()).optional(),
        })
        .optional(),
    })
    .optional(),
});

type QueryRequestBody = z.infer<typeof QueryRequestSchema>;

// ─── Query Routes Plugin ──────────────────────────────────────────────────────

export async function queryRoutes(fastify: FastifyInstance): Promise<void> {
  /**
   * POST /api/v1/query
   * Process a natural language query through the coordinator agent
   */
  fastify.post<{ Body: QueryRequestBody }>(
    '/',
    {
      preHandler: [authenticate, detectRequestPII, validateStoreAccess],
      schema: {
        tags: ['Query'],
        summary: 'Submit a natural language query to the agent system',
        security: [{ bearerAuth: [] }],
      },
    },
    async (
      request: FastifyRequest<{ Body: QueryRequestBody }>,
      reply: FastifyReply,
    ) => {
      const parseResult = QueryRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid query request',
          details: parseResult.error.flatten(),
          timestamp: new Date().toISOString(),
        });
      }

      const { text, modality, productId, storeContext } = parseResult.data;
      const userCtx = request.userContext;
      const queryId = nanoid(20);
      const startTime = Date.now();

      // Session ID: use existing or create new
      const sessionId = parseResult.data.sessionId ?? nanoid(16);

      // Build query object
      const userQuery: UserQuery = {
        id: queryId,
        sessionId,
        userId: userCtx.userId,
        storeId: userCtx.storeId,
        text,
        modality,
        productId,
        storeContext: {
          ...storeContext,
          regionId: storeContext?.regionContext?.regionId ?? userCtx.regionId,
          departmentId: storeContext?.departmentId ?? userCtx.departmentId,
        },
        clientTimestamp: new Date().toISOString(),
      };

      let agentResponse: AgentResponse;

      try {
        // Forward query to coordinator service
        const coordinatorUrl =
          process.env['COORDINATOR_SERVICE_URL'] ?? 'http://localhost:4000';

        const coordResponse = await fetch(`${coordinatorUrl}/process`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-User-Id': userCtx.userId,
            'X-Role-Id': userCtx.roleId,
            'X-Store-Id': userCtx.storeId,
            'X-Session-Id': sessionId,
            'X-Request-Id': queryId,
          },
          body: JSON.stringify({ query: userQuery, permissions: userCtx.permissions }),
          signal: AbortSignal.timeout(25_000), // 25s timeout
        });

        if (!coordResponse.ok) {
          const errorText = await coordResponse.text();
          throw new Error(`Coordinator error: ${errorText}`);
        }

        agentResponse = (await coordResponse.json()) as AgentResponse;

        // Layer 4 PII detection: scrub response answer before sending to client
        if (piiDetector.hasPII(agentResponse.answer)) {
          agentResponse.answer = piiDetector.redact(agentResponse.answer);
          agentResponse.contentRedacted = true;
        }
      } catch (err: unknown) {
        const isTimeout = err instanceof Error && err.name === 'TimeoutError';

        // Fallback response when coordinator is unavailable
        agentResponse = {
          queryId,
          sessionId,
          handledBy: 'fallback',
          answer: isTimeout
            ? 'I\'m taking too long to respond. Please try a simpler query or contact a manager.'
            : 'I\'m currently unable to process your request. Please try again shortly.',
          confidence: 'low',
          confidenceScore: 0.0,
          sources: [],
          humanValidated: false,
          safetyFlags: [],
          metadata: {
            processingTimeMs: Date.now() - startTime,
            tokensUsed: 0,
            ragChunksRetrieved: 0,
            cacheHit: false,
            modelVersion: 'fallback',
            timestamp: new Date().toISOString(),
          },
          roleFiltered: false,
          contentRedacted: false,
        };

        request.log.error({ err, queryId }, 'Coordinator service error');
      }

      // Persist query history asynchronously (don't block response)
      const pool = createPgPool();
      void pool
        .query(
          `INSERT INTO query_history
             (id, user_id, session_id, store_id, query_text, agent_used,
              confidence_score, processing_time_ms, tokens_used,
              rag_chunks_retrieved, cache_hit, human_validated, safety_flags,
              response_summary, pii_detected)
           VALUES ($1, $2, (SELECT id FROM sessions WHERE access_token_jti = $3 LIMIT 1),
                   $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            queryId,
            userCtx.userId,
            (request.user as { jti: string }).jti,
            userCtx.storeId,
            text,
            agentResponse.handledBy,
            agentResponse.confidenceScore,
            agentResponse.metadata.processingTimeMs,
            agentResponse.metadata.tokensUsed,
            agentResponse.metadata.ragChunksRetrieved,
            agentResponse.metadata.cacheHit,
            agentResponse.humanValidated,
            JSON.stringify(agentResponse.safetyFlags),
            agentResponse.answer.slice(0, 500),
            agentResponse.contentRedacted,
          ],
        )
        .catch((err: unknown) => {
          request.log.error({ err }, 'Failed to persist query history');
        });

      return reply.code(200).send(agentResponse);
    },
  );

  /**
   * GET /api/v1/query/history
   * Returns the user's recent query history for the current session
   */
  fastify.get(
    '/history',
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const userCtx = request.userContext;
      const pool = createPgPool();

      const { rows } = await pool.query(
        `SELECT id, query_text, query_category, agent_used, confidence_score,
                processing_time_ms, human_validated, feedback_score, created_at
         FROM query_history
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 50`,
        [userCtx.userId],
      );

      return reply.code(200).send({ queries: rows, count: rows.length });
    },
  );

  /**
   * POST /api/v1/query/:queryId/feedback
   * Submit feedback score for a query response
   */
  fastify.post<{ Params: { queryId: string }; Body: { score: number } }>(
    '/:queryId/feedback',
    { preHandler: [authenticate] },
    async (
      request: FastifyRequest<{ Params: { queryId: string }; Body: { score: number } }>,
      reply: FastifyReply,
    ) => {
      const { queryId } = request.params;
      const { score } = request.body;

      if (!score || score < 1 || score > 5) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Score must be between 1 and 5',
          timestamp: new Date().toISOString(),
        });
      }

      const pool = createPgPool();
      await pool.query(
        `UPDATE query_history SET feedback_score = $1 WHERE id = $2 AND user_id = $3`,
        [score, queryId, request.userContext.userId],
      );

      // Cache feedback in Redis for real-time analytics
      const redis = createRedisClient();
      await redis.lpush(`feedback:${new Date().toISOString().slice(0, 10)}`, JSON.stringify({
        queryId, score, userId: request.userContext.userId,
        storeId: request.userContext.storeId,
      }));

      return reply.code(200).send({ message: 'Feedback recorded' });
    },
  );
}
