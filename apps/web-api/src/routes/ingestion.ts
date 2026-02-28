/**
 * Document Ingestion Routes — RAG Pipeline Trigger (system_admin only)
 * POST /api/v1/ingestion/trigger           trigger a document ingestion job
 * GET  /api/v1/ingestion/jobs              list recent ingestion jobs
 * GET  /api/v1/ingestion/jobs/:jobId       get job status + progress
 * POST /api/v1/ingestion/jobs/:jobId/cancel cancel a running job
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { nanoid } from 'nanoid';
import { z } from 'zod';

import { authenticate } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { createPgPool, createRedisClient } from '../config/database.js';

// ─── Schemas ──────────────────────────────────────────────────────────────────

const TriggerSchema = z.object({
  /** Kafka topic or source name to consume from */
  source: z.enum(['kafka', 's3', 'manual']),
  /** Optional list of specific document IDs to (re)ingest */
  documentIds: z.array(z.string()).max(500).optional(),
  /** Target document type filter */
  documentType: z.enum([
    'safety_sheet', 'installation_manual', 'product_specification',
    'diy_guide', 'policy_document', 'training_material', 'promotional_content',
    'all',
  ]).default('all'),
  /** Overwrite existing vectors (re-ingest) or skip existing */
  overwriteExisting: z.boolean().default(false),
  /** Notify channel on completion */
  notifyChannel: z.string().optional(),
});

type TriggerBody = z.infer<typeof TriggerSchema>;

// ─── Job Status Keys (Redis) ──────────────────────────────────────────────────

const JOB_KEY = (jobId: string) => `ingestion:job:${jobId}`;
const JOB_TTL = 24 * 3600; // 24 hours

// ─── Ingestion Route Plugin ───────────────────────────────────────────────────

export async function ingestionRoutes(fastify: FastifyInstance): Promise<void> {

  /**
   * POST /api/v1/ingestion/trigger
   * Submit a new ingestion job. Returns jobId for polling.
   * Requires: system:config permission (system_admin only)
   */
  fastify.post<{ Body: TriggerBody }>(
    '/trigger',
    { preHandler: [authenticate, requirePermission('system:config')] },
    async (request: FastifyRequest<{ Body: TriggerBody }>, reply: FastifyReply) => {
      const body = TriggerSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', details: body.error.flatten() });
      }

      const { source, documentIds, documentType, overwriteExisting, notifyChannel } = body.data;
      const jobId = nanoid(20);
      const redis = createRedisClient();

      // Write job record to Redis
      const jobRecord = {
        jobId,
        status: 'queued',
        source,
        documentType,
        documentIds: documentIds ?? null,
        overwriteExisting,
        notifyChannel: notifyChannel ?? null,
        triggeredBy: request.userContext.userId,
        queuedAt: new Date().toISOString(),
        startedAt: null,
        completedAt: null,
        progress: 0,
        totalDocuments: 0,
        processedDocuments: 0,
        failedDocuments: 0,
        error: null,
      };

      await redis.setex(JOB_KEY(jobId), JOB_TTL, JSON.stringify(jobRecord));

      // Publish job to ingestion-worker via Redis stream/pub-sub
      await redis.publish(
        'ingestion:jobs',
        JSON.stringify({ jobId, source, documentType, documentIds, overwriteExisting }),
      );

      // Persist to PostgreSQL for long-term audit
      const pool = createPgPool();
      await pool.query(
        `INSERT INTO audit_logs (user_id, action, resource_type, resource_id, metadata)
         VALUES ($1, 'ingestion.triggered', 'ingestion_job', $2, $3)`,
        [
          request.userContext.userId,
          jobId,
          JSON.stringify({ source, documentType, overwriteExisting }),
        ],
      );

      return reply.code(202).send({
        jobId,
        status: 'queued',
        message: 'Ingestion job queued. Poll /api/v1/ingestion/jobs/:jobId for status.',
        estimatedStartMs: 5000,
      });
    },
  );

  /**
   * GET /api/v1/ingestion/jobs
   * List recent ingestion jobs (last 50, from Redis).
   * Requires: system:config
   */
  fastify.get(
    '/jobs',
    { preHandler: [authenticate, requirePermission('system:config')] },
    async (_request: FastifyRequest, reply: FastifyReply) => {
      const redis = createRedisClient();

      // Scan for all ingestion job keys
      const keys = await redis.keys('ingestion:job:*');
      const jobs: unknown[] = [];

      if (keys.length > 0) {
        const values = await redis.mget(...keys);
        for (const v of values) {
          if (v) {
            try { jobs.push(JSON.parse(v)); } catch { /* skip corrupted */ }
          }
        }
      }

      // Sort by queuedAt desc
      jobs.sort((a, b) =>
        new Date((b as { queuedAt: string }).queuedAt).getTime() -
        new Date((a as { queuedAt: string }).queuedAt).getTime(),
      );

      return reply.code(200).send({ jobs: jobs.slice(0, 50), count: jobs.length });
    },
  );

  /**
   * GET /api/v1/ingestion/jobs/:jobId
   * Fetch status and progress for a specific ingestion job.
   * Requires: system:config
   */
  fastify.get<{ Params: { jobId: string } }>(
    '/jobs/:jobId',
    { preHandler: [authenticate, requirePermission('system:config')] },
    async (request, reply) => {
      const { jobId } = request.params;
      const redis = createRedisClient();

      const raw = await redis.get(JOB_KEY(jobId));
      if (!raw) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Job not found or expired' });
      }

      return reply.code(200).send(JSON.parse(raw));
    },
  );

  /**
   * POST /api/v1/ingestion/jobs/:jobId/cancel
   * Request cancellation of a running ingestion job.
   * Requires: system:config
   */
  fastify.post<{ Params: { jobId: string } }>(
    '/jobs/:jobId/cancel',
    { preHandler: [authenticate, requirePermission('system:config')] },
    async (request, reply) => {
      const { jobId } = request.params;
      const redis = createRedisClient();

      const raw = await redis.get(JOB_KEY(jobId));
      if (!raw) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Job not found' });
      }

      const job = JSON.parse(raw) as { status: string };
      if (!['queued', 'running'].includes(job.status)) {
        return reply.code(409).send({
          code: 'CONFLICT',
          message: `Cannot cancel job in status: ${job.status}`,
        });
      }

      // Publish cancellation signal
      await redis.publish('ingestion:cancel', JSON.stringify({ jobId }));

      // Update status
      const updated = { ...job, status: 'cancelling', updatedAt: new Date().toISOString() };
      await redis.setex(JOB_KEY(jobId), JOB_TTL, JSON.stringify(updated));

      const pool = createPgPool();
      await pool.query(
        `INSERT INTO audit_logs (user_id, action, resource_type, resource_id, metadata)
         VALUES ($1, 'ingestion.cancelled', 'ingestion_job', $2, $3)`,
        [request.userContext.userId, jobId, JSON.stringify({ reason: 'admin_cancel' })],
      );

      return reply.code(200).send({ jobId, status: 'cancelling', message: 'Cancellation requested' });
    },
  );
}
