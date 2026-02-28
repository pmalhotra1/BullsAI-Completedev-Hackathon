/**
 * Coordinator Service - Entry Point
 * Fastify server exposing the LangGraph coordinator via HTTP.
 */

import 'dotenv/config';
import Fastify from 'fastify';
import FastifyCORS from '@fastify/cors';
import { z } from 'zod';
import type { UserQuery } from '@saks/shared-types';

import { processQuery } from './coordinator.js';
import { closeRedis } from './config/redis.js';

// ─── Validation Schema ────────────────────────────────────────────────────────

const ProcessRequestSchema = z.object({
  query: z.object({
    id: z.string(),
    sessionId: z.string(),
    userId: z.string(),
    storeId: z.string(),
    text: z.string().min(1).max(2000),
    modality: z.enum(['text', 'voice', 'image']),
    productId: z.string().optional(),
    storeContext: z.record(z.unknown()).optional(),
    clientTimestamp: z.string(),
  }),
  permissions: z.array(z.string()),
});

type ProcessRequestBody = z.infer<typeof ProcessRequestSchema>;

// ─── Bootstrap ────────────────────────────────────────────────────────────────

const PORT = parseInt(process.env['COORDINATOR_PORT'] ?? '4000');
const HOST = process.env['APP_HOST'] ?? '0.0.0.0';

async function bootstrap(): Promise<void> {
  const app = Fastify({
    logger: {
      level: process.env['LOG_LEVEL'] ?? 'info',
      file: `${process.env['LOG_DIR'] ?? './logs'}/coordinator.log`,
    },
    trustProxy: true,
  });

  // CORS (only allow internal services)
  await app.register(FastifyCORS, { origin: false });

  // Health check
  app.get('/health', async (_req, reply) => {
    return reply.code(200).send({
      status: 'healthy',
      service: 'coordinator-service',
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * POST /process
   * Main endpoint: accepts a UserQuery, runs through LangGraph, returns AgentResponse
   */
  app.post<{ Body: ProcessRequestBody }>(
    '/process',
    {},
    async (request, reply) => {
      const parseResult = ProcessRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid request',
          details: parseResult.error.flatten(),
        });
      }

      const { query, permissions } = parseResult.data;

      try {
        const response = await processQuery(query as UserQuery, permissions);
        return reply.code(200).send(response);
      } catch (err: unknown) {
        app.log.error({ err }, 'Coordinator processing error');
        return reply.code(500).send({
          code: 'INTERNAL_ERROR',
          message: 'Query processing failed',
          timestamp: new Date().toISOString(),
        });
      }
    },
  );

  /**
   * POST /resume/:sessionId
   * Resume a graph interrupted for Human-in-the-Loop validation
   */
  app.post<{
    Params: { sessionId: string };
    Body: {
      approved: boolean;
      validatorId: string;
      validatorRole: string;
      notes?: string;
    };
  }>(
    '/resume/:sessionId',
    {},
    async (request, reply) => {
      const { sessionId } = request.params;
      const { approved, validatorId, validatorRole, notes } = request.body;

      // LangGraph resume via Command (sends human response back to the interrupted graph)
      // In production, this would use the graph's checkpointer to resume
      // For Phase 1, we store the response in Redis and the graph polls for it
      const { createRedisClient } = await import('./config/redis.js');
      const redis = createRedisClient();

      await redis.setex(
        `hitl:response:${sessionId}`,
        60,
        JSON.stringify({ approved, validatorId, validatorRole, notes }),
      );

      return reply.code(200).send({ message: 'Validation response recorded', sessionId });
    },
  );

  await app.listen({ port: PORT, host: HOST });
  app.log.info(`Coordinator Service running on ${HOST}:${PORT}`);

  // Graceful shutdown
  const shutdown = async (): Promise<void> => {
    app.log.warn('Coordinator shutting down...');
    await app.close();
    await closeRedis();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

bootstrap().catch((err: unknown) => {
  console.error('Failed to start coordinator service:', err);
  process.exit(1);
});
