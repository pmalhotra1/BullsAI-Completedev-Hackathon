/**
 * Analytics Routes — Store & Agent Performance Metrics
 * GET /api/v1/analytics/store          store-level KPIs   (analytics:store)
 * GET /api/v1/analytics/agents         per-agent metrics  (analytics:store)
 * GET /api/v1/analytics/safety         safety trigger KPIs (analytics:store)
 * GET /api/v1/analytics/region         multi-store rollup  (analytics:region)
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';

import { authenticate } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { createPgPool, createRedisClient } from '../config/database.js';

// ─── Schemas ──────────────────────────────────────────────────────────────────

const DateRangeSchema = z.object({
  storeId: z.string().optional(),
  fromDate: z.string().datetime().optional(),
  toDate: z.string().datetime().optional(),
  granularity: z.enum(['day', 'week', 'month']).default('day'),
});

// ─── Analytics Route Plugin ───────────────────────────────────────────────────

export async function analyticsRoutes(fastify: FastifyInstance): Promise<void> {

  /**
   * GET /api/v1/analytics/store
   * Store-level KPIs: total queries, top agents, avg latency, feedback score.
   * Requires: analytics:store permission
   */
  fastify.get(
    '/store',
    { preHandler: [authenticate, requirePermission('analytics:store')] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const qp = DateRangeSchema.safeParse(request.query);
      if (!qp.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', details: qp.error.flatten() });
      }

      const userCtx = request.userContext;
      const { fromDate, toDate } = qp.data;
      const pool = createPgPool();

      // Respect store isolation
      const effectiveStoreId = userCtx.roleLevel < 6
        ? userCtx.storeId
        : (qp.data.storeId ?? userCtx.storeId);

      const params: unknown[] = [effectiveStoreId];
      let idx = 2;
      const dateClauses: string[] = [];
      if (fromDate) { dateClauses.push(`created_at >= $${idx++}`); params.push(fromDate); }
      if (toDate) { dateClauses.push(`created_at <= $${idx++}`); params.push(toDate); }
      const dateWhere = dateClauses.length ? `AND ${dateClauses.join(' AND ')}` : '';

      // Summary KPIs
      const { rows: kpi } = await pool.query(
        `SELECT
           COUNT(*)                                          AS total_queries,
           ROUND(AVG(processing_time_ms)::NUMERIC, 0)       AS avg_latency_ms,
           PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY processing_time_ms)
                                                            AS p95_latency_ms,
           ROUND(AVG(confidence_score)::NUMERIC, 3)         AS avg_confidence,
           ROUND(AVG(feedback_score)::NUMERIC, 2)           AS avg_feedback,
           SUM(CASE WHEN human_validated THEN 1 ELSE 0 END) AS human_validated_count,
           SUM(CASE WHEN pii_detected    THEN 1 ELSE 0 END) AS pii_detected_count,
           SUM(CASE WHEN cache_hit       THEN 1 ELSE 0 END) AS cache_hits
         FROM query_history
         WHERE store_id = $1 ${dateWhere}`,
        params,
      );

      // Daily query volume
      const { rows: daily } = await pool.query(
        `SELECT DATE(created_at) AS date, COUNT(*) AS queries
         FROM query_history
         WHERE store_id = $1 ${dateWhere}
         GROUP BY DATE(created_at)
         ORDER BY date DESC
         LIMIT 30`,
        params,
      );

      // Top query categories
      const { rows: categories } = await pool.query(
        `SELECT query_category, COUNT(*) AS count
         FROM query_history
         WHERE store_id = $1 AND query_category IS NOT NULL ${dateWhere}
         GROUP BY query_category
         ORDER BY count DESC`,
        params,
      );

      return reply.code(200).send({
        storeId: effectiveStoreId,
        kpi: kpi[0],
        dailyVolume: daily,
        queryCategories: categories,
      });
    },
  );

  /**
   * GET /api/v1/analytics/agents
   * Per-specialist-agent breakdown: accuracy, latency, failure rate.
   * Requires: analytics:store
   */
  fastify.get(
    '/agents',
    { preHandler: [authenticate, requirePermission('analytics:store')] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const qp = DateRangeSchema.safeParse(request.query);
      if (!qp.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR' });
      }

      const userCtx = request.userContext;
      const effectiveStoreId = userCtx.roleLevel < 6
        ? userCtx.storeId
        : (qp.data.storeId ?? userCtx.storeId);

      const pool = createPgPool();
      const params: unknown[] = [effectiveStoreId];
      let idx = 2;
      const dateClauses: string[] = [];
      if (qp.data.fromDate) { dateClauses.push(`created_at >= $${idx++}`); params.push(qp.data.fromDate); }
      if (qp.data.toDate) { dateClauses.push(`created_at <= $${idx++}`); params.push(qp.data.toDate); }
      const dateWhere = dateClauses.length ? `AND ${dateClauses.join(' AND ')}` : '';

      const { rows } = await pool.query(
        `SELECT
           agent_used                                              AS agent,
           COUNT(*)                                               AS total_queries,
           ROUND(AVG(confidence_score)::NUMERIC, 3)              AS avg_confidence,
           ROUND(AVG(processing_time_ms)::NUMERIC, 0)            AS avg_latency_ms,
           PERCENTILE_CONT(0.95) WITHIN GROUP
             (ORDER BY processing_time_ms)                        AS p95_latency_ms,
           SUM(CASE WHEN confidence_score >= 0.8 THEN 1 ELSE 0 END)  AS high_confidence,
           SUM(CASE WHEN confidence_score < 0.5  THEN 1 ELSE 0 END)  AS low_confidence,
           SUM(CASE WHEN human_validated THEN 1 ELSE 0 END)      AS escalated,
           ROUND(AVG(feedback_score)::NUMERIC, 2)                AS avg_feedback,
           SUM(rag_chunks_retrieved)                             AS total_rag_chunks,
           SUM(CASE WHEN cache_hit THEN 1 ELSE 0 END)            AS cache_hits
         FROM query_history
         WHERE store_id = $1 ${dateWhere}
         GROUP BY agent_used
         ORDER BY total_queries DESC`,
        params,
      );

      return reply.code(200).send({ storeId: effectiveStoreId, agents: rows });
    },
  );

  /**
   * GET /api/v1/analytics/safety
   * Safety rule trigger frequency and escalation rates.
   * Requires: analytics:store
   */
  fastify.get(
    '/safety',
    { preHandler: [authenticate, requirePermission('analytics:store')] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const qp = DateRangeSchema.safeParse(request.query);
      if (!qp.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR' });
      }

      const userCtx = request.userContext;
      const effectiveStoreId = userCtx.roleLevel < 6
        ? userCtx.storeId
        : (qp.data.storeId ?? userCtx.storeId);

      const pool = createPgPool();
      const params: unknown[] = [effectiveStoreId];
      let idx = 2;
      const dateClauses: string[] = [];
      if (qp.data.fromDate) { dateClauses.push(`se.created_at >= $${idx++}`); params.push(qp.data.fromDate); }
      if (qp.data.toDate) { dateClauses.push(`se.created_at <= $${idx++}`); params.push(qp.data.toDate); }
      const dateWhere = dateClauses.length ? `AND ${dateClauses.join(' AND ')}` : '';

      // Escalation summary
      const { rows: escalationSummary } = await pool.query(
        `SELECT
           escalation_type,
           COUNT(*)                                                AS total,
           SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END)  AS resolved,
           SUM(CASE WHEN status = 'open'     THEN 1 ELSE 0 END)  AS open,
           ROUND(AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)))::NUMERIC / 60, 1)
                                                                  AS avg_resolution_minutes
         FROM safety_escalations se
         WHERE se.store_id = $1 ${dateWhere}
         GROUP BY escalation_type
         ORDER BY total DESC`,
        params,
      );

      // Query history safety flags count
      const { rows: flagStats } = await pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE safety_flags != '[]'::jsonb AND safety_flags IS NOT NULL)
                          AS queries_with_safety_flags,
           COUNT(*)       AS total_queries
         FROM query_history
         WHERE store_id = $1 ${dateWhere.replace(/se\./g, '')}`,
        params,
      );

      // Redis live PII counter
      const redis = createRedisClient();
      const todayKey = `pii:detected:${new Date().toISOString().slice(0, 10)}`;
      const piiTodayCount = parseInt((await redis.get(todayKey)) ?? '0');

      return reply.code(200).send({
        storeId: effectiveStoreId,
        escalationSummary,
        querySafetyStats: flagStats[0],
        piiDetectedToday: piiTodayCount,
      });
    },
  );

  /**
   * GET /api/v1/analytics/region
   * Multi-store rollup for regional managers.
   * Requires: analytics:region permission
   */
  fastify.get(
    '/region',
    { preHandler: [authenticate, requirePermission('analytics:region')] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const qp = DateRangeSchema.safeParse(request.query);
      if (!qp.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR' });
      }

      const userCtx = request.userContext;
      const pool = createPgPool();

      const params: unknown[] = [userCtx.regionId ?? userCtx.storeId];
      let idx = 2;
      const dateClauses: string[] = [];
      if (qp.data.fromDate) { dateClauses.push(`qh.created_at >= $${idx++}`); params.push(qp.data.fromDate); }
      if (qp.data.toDate) { dateClauses.push(`qh.created_at <= $${idx++}`); params.push(qp.data.toDate); }
      const dateWhere = dateClauses.length ? `AND ${dateClauses.join(' AND ')}` : '';

      const { rows } = await pool.query(
        `SELECT
           s.id               AS store_id,
           s.name             AS store_name,
           COUNT(qh.id)       AS total_queries,
           ROUND(AVG(qh.processing_time_ms)::NUMERIC, 0) AS avg_latency_ms,
           ROUND(AVG(qh.confidence_score)::NUMERIC, 3)   AS avg_confidence,
           ROUND(AVG(qh.feedback_score)::NUMERIC, 2)     AS avg_feedback
         FROM stores s
         LEFT JOIN query_history qh ON qh.store_id = s.id ${dateWhere}
         WHERE s.region_id = $1
         GROUP BY s.id, s.name
         ORDER BY total_queries DESC`,
        params,
      );

      return reply.code(200).send({ regionId: userCtx.regionId, stores: rows });
    },
  );
}
