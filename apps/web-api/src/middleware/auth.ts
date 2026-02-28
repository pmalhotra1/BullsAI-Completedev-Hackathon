/**
 * Authentication Middleware
 * JWT verification, token revocation check, session validation
 */

import type { FastifyRequest, FastifyReply } from 'fastify';
import type { JWTPayload, UserContext } from '@saks/shared-types';
import { PERMISSION_MATRIX } from '@saks/shared-types';

import { createPgPool, createRedisClient } from '../config/database.js';

// Extend Fastify request with userContext
declare module 'fastify' {
  interface FastifyRequest {
    userContext: UserContext;
  }
}

/**
 * preHandler hook: verify JWT, check revocation, build userContext
 */
export async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  try {
    // 1. Verify JWT signature (throws on invalid/expired)
    await request.jwtVerify();

    const payload = request.user as JWTPayload;

    // 2. Check token revocation in Redis
    const redis = createRedisClient();
    const isRevoked = await redis.get(`revoked:${payload.jti}`);
    if (isRevoked) {
      return reply.code(401).send({
        code: 'AUTH_INVALID_TOKEN',
        message: 'Token has been revoked',
        timestamp: new Date().toISOString(),
      });
    }

    // 3. Verify session is still active in PostgreSQL
    const pool = createPgPool();
    const { rows } = await pool.query<{ status: string }>(
      `SELECT status FROM sessions WHERE access_token_jti = $1 AND expires_at > NOW()`,
      [payload.jti],
    );

    if (rows.length === 0 || rows[0]?.status !== 'active') {
      return reply.code(401).send({
        code: 'AUTH_TOKEN_EXPIRED',
        message: 'Session is no longer active',
        timestamp: new Date().toISOString(),
      });
    }

    // 4. Build UserContext from JWT payload
    request.userContext = {
      userId: payload.sub,
      email: payload.email,
      displayName: '',          // filled from DB if needed
      roleId: payload.role,
      storeId: payload.storeId,
      storeIds: payload.storeIds,
      departmentId: payload.departmentId,
      regionId: payload.regionId,
      permissions: PERMISSION_MATRIX[payload.role],
      sessionId: payload.sessionId,
      sessionExpiresAt: new Date(payload.exp * 1000).toISOString(),
      mfaVerified: payload.mfaVerified,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Authentication failed';
    const code = message.includes('expired') ? 'AUTH_TOKEN_EXPIRED' : 'AUTH_INVALID_TOKEN';
    return reply.code(401).send({
      code,
      message,
      timestamp: new Date().toISOString(),
    });
  }
}

/**
 * Optional auth: attaches userContext if token present, does not fail if absent
 */
export async function optionalAuthenticate(
  request: FastifyRequest,
  _reply: FastifyReply,
): Promise<void> {
  if (request.headers.authorization) {
    try {
      await authenticate(request, _reply);
    } catch {
      // Silently ignore auth errors for optional routes
    }
  }
}
