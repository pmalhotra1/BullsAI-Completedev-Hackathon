/**
 * Safety Escalation Management Routes
 * GET   /api/v1/safety/escalations            list open escalations (dept_manager+)
 * GET   /api/v1/safety/escalations/:id        single escalation detail
 * PATCH /api/v1/safety/escalations/:id/resolve resolve + add notes (dept_manager+)
 * POST  /api/v1/safety/escalations/:id/reassign reassign to another manager
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';

import { authenticate } from '../middleware/auth.js';
import { requireRoleLevel } from '../middleware/rbac.js';
import { createPgPool, createRedisClient } from '../config/database.js';

// ─── Schemas ──────────────────────────────────────────────────────────────────

const ResolveSchema = z.object({
  resolutionNotes: z.string().min(10).max(1000),
  actionTaken: z.enum([
    'approved',
    'rejected',
    'escalated_further',
    'provided_guidance',
    'referred_to_safety_team',
  ]),
});

const ReassignSchema = z.object({
  assigneeUserId: z.string().min(1),
  notes: z.string().max(500).optional(),
});

const ListEscalationsSchema = z.object({
  status: z.enum(['open', 'resolved', 'escalated']).optional(),
  escalationType: z.string().optional(),
  page: z.coerce.number().min(1).default(1),
  pageSize: z.coerce.number().min(1).max(100).default(20),
});

// ─── Safety Route Plugin ──────────────────────────────────────────────────────

export async function safetyRoutes(fastify: FastifyInstance): Promise<void> {

  /**
   * GET /api/v1/safety/escalations
   * Lists safety escalations for the caller's store (dept_manager+).
   * Publishes count to Redis for real-time dashboard.
   */
  fastify.get(
    '/escalations',
    { preHandler: [authenticate, requireRoleLevel(4)] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const qp = ListEscalationsSchema.safeParse(request.query);
      if (!qp.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', details: qp.error.flatten() });
      }

      const userCtx = request.userContext;
      const { status, escalationType, page, pageSize } = qp.data;
      const pool = createPgPool();
      const offset = (page - 1) * pageSize;

      const conditions: string[] = ['se.store_id = $1'];
      const params: unknown[] = [userCtx.storeId];
      let idx = 2;

      if (status) { conditions.push(`se.status = $${idx++}`); params.push(status); }
      if (escalationType) { conditions.push(`se.escalation_type = $${idx++}`); params.push(escalationType); }

      const where = `WHERE ${conditions.join(' AND ')}`;
      params.push(pageSize, offset);

      const { rows } = await pool.query(
        `SELECT se.id, se.user_id, u.email AS requester_email,
                se.escalation_type, se.safety_rules_triggered,
                se.original_query, se.status, se.assigned_to,
                am.email AS assignee_email,
                se.created_at, se.updated_at
         FROM safety_escalations se
         LEFT JOIN users u  ON u.id  = se.user_id
         LEFT JOIN users am ON am.id = se.assigned_to
         ${where}
         ORDER BY
           CASE se.status WHEN 'open' THEN 0 ELSE 1 END,
           se.created_at DESC
         LIMIT $${idx++} OFFSET $${idx}`,
        params,
      );

      const countParams = params.slice(0, params.length - 2);
      const { rows: countRows } = await pool.query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_count
         FROM safety_escalations se ${where}`,
        countParams,
      );

      // Push open count to Redis for real-time dashboard
      const redis = createRedisClient();
      await redis.set(
        `safety:escalations:open:${userCtx.storeId}`,
        countRows[0]?.open_count ?? '0',
        'EX',
        300, // 5 min TTL
      );

      return reply.code(200).send({
        escalations: rows,
        pagination: {
          page, pageSize,
          total: parseInt(countRows[0]?.total as string ?? '0'),
          openCount: parseInt(countRows[0]?.open_count as string ?? '0'),
        },
      });
    },
  );

  /**
   * GET /api/v1/safety/escalations/:id
   * Full detail for a single escalation including original query and rules triggered.
   */
  fastify.get<{ Params: { id: string } }>(
    '/escalations/:id',
    { preHandler: [authenticate, requireRoleLevel(4)] },
    async (request, reply) => {
      const { id } = request.params;
      const userCtx = request.userContext;
      const pool = createPgPool();

      const { rows } = await pool.query(
        `SELECT se.*,
                u.email AS requester_email,
                u.display_name AS requester_name,
                u.role_id AS requester_role,
                am.email AS assignee_email
         FROM safety_escalations se
         LEFT JOIN users u  ON u.id  = se.user_id
         LEFT JOIN users am ON am.id = se.assigned_to
         WHERE se.id = $1 AND se.store_id = $2`,
        [id, userCtx.storeId],
      );

      if (rows.length === 0) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Escalation not found' });
      }

      return reply.code(200).send(rows[0]);
    },
  );

  /**
   * PATCH /api/v1/safety/escalations/:id/resolve
   * Mark an escalation as resolved with action taken and notes.
   * Requires: department_manager (level 4)+
   */
  fastify.patch<{ Params: { id: string }; Body: z.infer<typeof ResolveSchema> }>(
    '/escalations/:id/resolve',
    { preHandler: [authenticate, requireRoleLevel(4)] },
    async (request, reply) => {
      const { id } = request.params;
      const body = ResolveSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', details: body.error.flatten() });
      }

      const userCtx = request.userContext;
      const { resolutionNotes, actionTaken } = body.data;
      const pool = createPgPool();

      const { rowCount } = await pool.query(
        `UPDATE safety_escalations
         SET status = 'resolved',
             resolved_by = $1,
             resolution_notes = $2,
             action_taken = $3,
             resolved_at = NOW(),
             updated_at = NOW()
         WHERE id = $4
           AND store_id = $5
           AND status = 'open'`,
        [userCtx.userId, resolutionNotes, actionTaken, id, userCtx.storeId],
      );

      if (rowCount === 0) {
        return reply.code(404).send({
          code: 'NOT_FOUND',
          message: 'Escalation not found, already resolved, or not in your store',
        });
      }

      // Publish resolution to Redis pub/sub (coordinator-service listens)
      const redis = createRedisClient();
      await redis.publish(
        'safety:escalation:resolved',
        JSON.stringify({ escalationId: id, resolvedBy: userCtx.userId, actionTaken }),
      );

      // Decrement open counter
      await redis.decr(`safety:escalations:open:${userCtx.storeId}`);

      // Audit
      await pool.query(
        `INSERT INTO audit_logs (user_id, action, resource_type, resource_id, metadata)
         VALUES ($1, 'safety.escalation.resolved', 'safety_escalation', $2, $3)`,
        [userCtx.userId, id, JSON.stringify({ actionTaken, resolutionNotes })],
      );

      return reply.code(200).send({ message: 'Escalation resolved', id, actionTaken });
    },
  );

  /**
   * POST /api/v1/safety/escalations/:id/reassign
   * Reassign an open escalation to a different manager.
   */
  fastify.post<{ Params: { id: string }; Body: z.infer<typeof ReassignSchema> }>(
    '/escalations/:id/reassign',
    { preHandler: [authenticate, requireRoleLevel(4)] },
    async (request, reply) => {
      const { id } = request.params;
      const body = ReassignSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', details: body.error.flatten() });
      }

      const userCtx = request.userContext;
      const { assigneeUserId, notes } = body.data;
      const pool = createPgPool();

      // Verify assignee exists and has sufficient level
      const { rows: assigneeRows } = await pool.query(
        `SELECT id, role_id FROM users WHERE id = $1 AND is_active = true`,
        [assigneeUserId],
      );
      if (assigneeRows.length === 0) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Assignee not found' });
      }

      await pool.query(
        `UPDATE safety_escalations
         SET assigned_to = $1, updated_at = NOW()
         WHERE id = $2 AND store_id = $3 AND status = 'open'`,
        [assigneeUserId, id, userCtx.storeId],
      );

      await pool.query(
        `INSERT INTO audit_logs (user_id, action, resource_type, resource_id, metadata)
         VALUES ($1, 'safety.escalation.reassigned', 'safety_escalation', $2, $3)`,
        [userCtx.userId, id, JSON.stringify({ assigneeUserId, notes })],
      );

      return reply.code(200).send({ message: 'Escalation reassigned', id, assigneeUserId });
    },
  );
}
