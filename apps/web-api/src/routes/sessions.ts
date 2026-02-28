/**
 * Session Management Routes
 * GET    /api/v1/sessions              list caller's active sessions
 * DELETE /api/v1/sessions/:jti         revoke a specific session token
 * DELETE /api/v1/sessions              revoke ALL other sessions (security lockdown)
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { JWTPayload } from '@saks/shared-types';

import { authenticate } from '../middleware/auth.js';
import { createPgPool, createRedisClient } from '../config/database.js';

// ─── Sessions Route Plugin ────────────────────────────────────────────────────

export async function sessionRoutes(fastify: FastifyInstance): Promise<void> {

  /**
   * GET /api/v1/sessions
   * Returns all active sessions for the authenticated user.
   */
  fastify.get(
    '/',
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const userCtx = request.userContext;
      const pool = createPgPool();

      const { rows } = await pool.query(
        `SELECT id, store_id, role_id, ip_address, user_agent,
                created_at, expires_at, status,
                (access_token_jti = $2) AS is_current
         FROM sessions
         WHERE user_id = $1
           AND status = 'active'
           AND expires_at > NOW()
         ORDER BY created_at DESC`,
        [userCtx.userId, (request.user as JWTPayload).jti],
      );

      return reply.code(200).send({ sessions: rows, count: rows.length });
    },
  );

  /**
   * DELETE /api/v1/sessions/:jti
   * Revoke a specific session by its access-token JTI.
   * Users can only revoke their own sessions.
   */
  fastify.delete<{ Params: { jti: string } }>(
    '/:jti',
    { preHandler: [authenticate] },
    async (request: FastifyRequest<{ Params: { jti: string } }>, reply: FastifyReply) => {
      const { jti } = request.params;
      const userCtx = request.userContext;
      const currentJti = (request.user as JWTPayload).jti;

      const pool = createPgPool();
      const redis = createRedisClient();

      // Verify ownership
      const { rows } = await pool.query(
        `SELECT id, access_token_jti, expires_at
         FROM sessions
         WHERE access_token_jti = $1 AND user_id = $2 AND status = 'active'`,
        [jti, userCtx.userId],
      );

      if (rows.length === 0) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Session not found or already revoked' });
      }

      const session = rows[0];

      // Revoke in DB
      await pool.query(
        `UPDATE sessions SET status = 'revoked', updated_at = NOW() WHERE access_token_jti = $1`,
        [jti],
      );

      // Add to Redis revoked set
      const expiresAt = new Date(session.expires_at as string).getTime();
      const ttl = Math.max(1, Math.floor((expiresAt - Date.now()) / 1000));
      await redis.setex(`revoked:${jti}`, ttl, '1');
      await redis.del(`session:${jti}`);

      // If revoking current session, return logout indication
      const isCurrentSession = jti === currentJti;

      return reply.code(200).send({
        message: 'Session revoked',
        sessionRevoked: jti,
        loggedOut: isCurrentSession,
      });
    },
  );

  /**
   * DELETE /api/v1/sessions
   * Revoke ALL sessions except the current one (security lockdown).
   */
  fastify.delete(
    '/',
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const userCtx = request.userContext;
      const currentJti = (request.user as JWTPayload).jti;
      const pool = createPgPool();
      const redis = createRedisClient();

      // Get all other active sessions
      const { rows } = await pool.query(
        `SELECT access_token_jti, expires_at
         FROM sessions
         WHERE user_id = $1
           AND status = 'active'
           AND access_token_jti != $2
           AND expires_at > NOW()`,
        [userCtx.userId, currentJti],
      );

      // Revoke all in DB
      await pool.query(
        `UPDATE sessions SET status = 'revoked', updated_at = NOW()
         WHERE user_id = $1 AND status = 'active' AND access_token_jti != $2`,
        [userCtx.userId, currentJti],
      );

      // Add each to Redis revoked set
      const pipeline = redis.pipeline();
      for (const session of rows) {
        const expiresAt = new Date(session.expires_at as string).getTime();
        const ttl = Math.max(1, Math.floor((expiresAt - Date.now()) / 1000));
        pipeline.setex(`revoked:${session.access_token_jti}`, ttl, '1');
        pipeline.del(`session:${session.access_token_jti}`);
      }
      await pipeline.exec();

      return reply.code(200).send({
        message: `Revoked ${rows.length} other session(s)`,
        revokedCount: rows.length,
      });
    },
  );
}
