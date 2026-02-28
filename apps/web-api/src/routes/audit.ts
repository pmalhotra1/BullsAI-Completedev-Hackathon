/**
 * Audit Routes — Compliance & Observability
 * GET /api/v1/audit/logs                 paginated audit log (dept_manager+)
 * GET /api/v1/audit/safety-escalations   safety escalation history (dept_manager+)
 * GET /api/v1/audit/pii-events           PII detection events (store_manager+)
 * GET /api/v1/audit/query-stats          per-user / per-store query stats (dept_manager+)
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';

import { authenticate } from '../middleware/auth.js';
import { requireRoleLevel } from '../middleware/rbac.js';
import { createPgPool, createRedisClient } from '../config/database.js';

// ─── Schemas ──────────────────────────────────────────────────────────────────

const AuditLogQuerySchema = z.object({
  userId: z.string().optional(),
  action: z.string().optional(),
  resourceType: z.string().optional(),
  storeId: z.string().optional(),
  fromDate: z.string().datetime().optional(),
  toDate: z.string().datetime().optional(),
  page: z.coerce.number().min(1).default(1),
  pageSize: z.coerce.number().min(1).max(200).default(50),
});

const EscalationQuerySchema = z.object({
  storeId: z.string().optional(),
  status: z.enum(['open', 'resolved', 'escalated']).optional(),
  fromDate: z.string().datetime().optional(),
  toDate: z.string().datetime().optional(),
  page: z.coerce.number().min(1).default(1),
  pageSize: z.coerce.number().min(1).max(100).default(25),
});

// ─── Audit Route Plugin ───────────────────────────────────────────────────────

export async function auditRoutes(fastify: FastifyInstance): Promise<void> {

  /**
   * GET /api/v1/audit/logs
   * Paginated audit_logs with action/user/date filters.
   * Minimum role: department_manager (level 4)
   * Store-scoped: managers only see their own store's logs unless regional+.
   */
  fastify.get(
    '/logs',
    { preHandler: [authenticate, requireRoleLevel(4)] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const qp = AuditLogQuerySchema.safeParse(request.query);
      if (!qp.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', details: qp.error.flatten() });
      }

      const userCtx = request.userContext;
      const { userId, action, resourceType, storeId, fromDate, toDate, page, pageSize } = qp.data;
      const pool = createPgPool();
      const offset = (page - 1) * pageSize;

      const conditions: string[] = [];
      const params: unknown[] = [];
      let idx = 1;

      // Store isolation: level < 6 (below regional_manager) sees own store only
      if (userCtx.roleLevel < 6) {
        conditions.push(`al.store_id = $${idx++}`);
        params.push(storeId ?? userCtx.storeId);
      } else if (storeId) {
        conditions.push(`al.store_id = $${idx++}`);
        params.push(storeId);
      }

      if (userId) { conditions.push(`al.user_id = $${idx++}`); params.push(userId); }
      if (action) { conditions.push(`al.action ILIKE $${idx++}`); params.push(`%${action}%`); }
      if (resourceType) { conditions.push(`al.resource_type = $${idx++}`); params.push(resourceType); }
      if (fromDate) { conditions.push(`al.created_at >= $${idx++}`); params.push(fromDate); }
      if (toDate) { conditions.push(`al.created_at <= $${idx++}`); params.push(toDate); }

      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      params.push(pageSize, offset);

      const { rows } = await pool.query(
        `SELECT al.id, al.user_id, u.email, al.action, al.resource_type,
                al.resource_id, al.ip_address, al.metadata, al.created_at
         FROM audit_logs al
         LEFT JOIN users u ON u.id = al.user_id
         ${where}
         ORDER BY al.created_at DESC
         LIMIT $${idx++} OFFSET $${idx}`,
        params,
      );

      const countParams = params.slice(0, params.length - 2);
      const { rows: countRows } = await pool.query(
        `SELECT COUNT(*) AS total FROM audit_logs al ${where}`,
        countParams,
      );

      return reply.code(200).send({
        logs: rows,
        pagination: {
          page,
          pageSize,
          total: parseInt(countRows[0]?.total as string ?? '0'),
        },
      });
    },
  );

  /**
   * GET /api/v1/audit/safety-escalations
   * Safety escalation events — who triggered what, when, and resolution status.
   * Minimum role: department_manager (level 4)
   */
  fastify.get(
    '/safety-escalations',
    { preHandler: [authenticate, requireRoleLevel(4)] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const qp = EscalationQuerySchema.safeParse(request.query);
      if (!qp.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', details: qp.error.flatten() });
      }

      const userCtx = request.userContext;
      const { storeId, status, fromDate, toDate, page, pageSize } = qp.data;
      const pool = createPgPool();
      const offset = (page - 1) * pageSize;

      const conditions: string[] = [];
      const params: unknown[] = [];
      let idx = 1;

      // Store isolation
      const effectiveStoreId = userCtx.roleLevel < 6 ? userCtx.storeId : (storeId ?? null);
      if (effectiveStoreId) {
        conditions.push(`se.store_id = $${idx++}`);
        params.push(effectiveStoreId);
      }
      if (status) { conditions.push(`se.status = $${idx++}`); params.push(status); }
      if (fromDate) { conditions.push(`se.created_at >= $${idx++}`); params.push(fromDate); }
      if (toDate) { conditions.push(`se.created_at <= $${idx++}`); params.push(toDate); }

      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      params.push(pageSize, offset);

      const { rows } = await pool.query(
        `SELECT se.id, se.user_id, u.email, se.store_id, se.query_id,
                se.escalation_type, se.safety_rules_triggered, se.original_query,
                se.status, se.resolved_by, se.resolution_notes,
                se.created_at, se.resolved_at
         FROM safety_escalations se
         LEFT JOIN users u ON u.id = se.user_id
         ${where}
         ORDER BY se.created_at DESC
         LIMIT $${idx++} OFFSET $${idx}`,
        params,
      );

      const countParams = params.slice(0, params.length - 2);
      const { rows: countRows } = await pool.query(
        `SELECT COUNT(*) AS total FROM safety_escalations se ${where}`,
        countParams,
      );

      return reply.code(200).send({
        escalations: rows,
        pagination: {
          page, pageSize,
          total: parseInt(countRows[0]?.total as string ?? '0'),
        },
      });
    },
  );

  /**
   * GET /api/v1/audit/pii-events
   * PII detection events from query_history and Redis daily counters.
   * Minimum role: store_manager (level 5) — sensitive compliance data.
   */
  fastify.get(
    '/pii-events',
    { preHandler: [authenticate, requireRoleLevel(5)] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const userCtx = request.userContext;
      const pool = createPgPool();
      const redis = createRedisClient();

      // Fetch from query_history where pii_detected = true
      const storeCondition = userCtx.roleLevel < 6 ? `AND qh.store_id = $1` : '';
      const params: unknown[] = userCtx.roleLevel < 6 ? [userCtx.storeId] : [];

      const { rows } = await pool.query(
        `SELECT qh.id, qh.user_id, u.email, qh.store_id,
                qh.agent_used, qh.created_at
         FROM query_history qh
         LEFT JOIN users u ON u.id = qh.user_id
         WHERE qh.pii_detected = true ${storeCondition}
         ORDER BY qh.created_at DESC
         LIMIT 100`,
        params,
      );

      // Redis daily PII counters (last 7 days)
      const today = new Date();
      const dailyCounts: Record<string, number> = {};
      for (let i = 0; i < 7; i++) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        const key = `pii:detected:${d.toISOString().slice(0, 10)}`;
        const count = await redis.get(key);
        dailyCounts[d.toISOString().slice(0, 10)] = parseInt(count ?? '0');
      }

      return reply.code(200).send({
        recentEvents: rows,
        dailyDetectionCounts: dailyCounts,
        totalLast100: rows.length,
      });
    },
  );

  /**
   * GET /api/v1/audit/query-stats
   * Aggregated query statistics by agent, confidence, and user.
   * Minimum role: department_manager (level 4)
   */
  fastify.get(
    '/query-stats',
    { preHandler: [authenticate, requireRoleLevel(4)] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const userCtx = request.userContext;
      const pool = createPgPool();

      const storeCondition = userCtx.roleLevel < 6 ? `WHERE store_id = $1` : '';
      const params: unknown[] = userCtx.roleLevel < 6 ? [userCtx.storeId] : [];

      const { rows: agentStats } = await pool.query(
        `SELECT agent_used,
                COUNT(*)                               AS total_queries,
                ROUND(AVG(confidence_score)::NUMERIC, 3) AS avg_confidence,
                ROUND(AVG(processing_time_ms)::NUMERIC, 0) AS avg_latency_ms,
                SUM(CASE WHEN human_validated THEN 1 ELSE 0 END) AS human_validated_count,
                SUM(CASE WHEN feedback_score IS NOT NULL THEN 1 ELSE 0 END) AS feedback_count,
                ROUND(AVG(feedback_score)::NUMERIC, 2) AS avg_feedback
         FROM query_history
         ${storeCondition}
         GROUP BY agent_used
         ORDER BY total_queries DESC`,
        params,
      );

      const { rows: dailyStats } = await pool.query(
        `SELECT DATE(created_at) AS date,
                COUNT(*) AS queries,
                ROUND(AVG(processing_time_ms)::NUMERIC, 0) AS avg_latency_ms
         FROM query_history
         ${storeCondition ? storeCondition + ' AND' : 'WHERE'} created_at >= NOW() - INTERVAL '30 days'
         GROUP BY DATE(created_at)
         ORDER BY date DESC`,
        params,
      );

      return reply.code(200).send({ agentStats, dailyStats });
    },
  );
}
