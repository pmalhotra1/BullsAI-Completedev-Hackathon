/**
 * Authentication Routes
 * POST /api/v1/auth/login
 * POST /api/v1/auth/logout
 * POST /api/v1/auth/refresh
 * GET  /api/v1/auth/me
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import bcrypt from 'bcrypt';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { JWTPayload, AuthTokens } from '@saks/shared-types';
import { PERMISSION_MATRIX, ROLE_REGISTRY } from '@saks/shared-types';

import { createPgPool, createRedisClient } from '../config/database.js';
import { authenticate } from '../middleware/auth.js';

// ─── Request/Response Schemas ─────────────────────────────────────────────────

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  storeId: z.string().uuid().optional(),
});

const RefreshSchema = z.object({
  refreshToken: z.string().min(10),
});

type LoginBody = z.infer<typeof LoginSchema>;
type RefreshBody = z.infer<typeof RefreshSchema>;

// ─── Auth Route Plugin ────────────────────────────────────────────────────────

export async function authRoutes(fastify: FastifyInstance): Promise<void> {
  /**
   * POST /api/v1/auth/login
   * Authenticates user, creates session, returns JWT tokens
   */
  fastify.post<{ Body: LoginBody }>(
    '/login',
    {
      schema: {
        tags: ['Authentication'],
        summary: 'Login with email and password',
        body: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', format: 'email' },
            password: { type: 'string', minLength: 8 },
            storeId: { type: 'string', format: 'uuid' },
          },
        },
      },
    },
    async (request: FastifyRequest<{ Body: LoginBody }>, reply: FastifyReply) => {
      const body = LoginSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Invalid request body',
          details: body.error.flatten(),
          timestamp: new Date().toISOString(),
        });
      }

      const { email, password, storeId } = body.data;
      const pool = createPgPool();

      // Fetch user with role and store info
      const { rows } = await pool.query(
        `SELECT u.id, u.email, u.display_name, u.password_hash, u.role_id,
                u.primary_store_id, u.department_id, u.region_id,
                u.is_active, u.failed_login_count, u.locked_until,
                u.mfa_enabled
         FROM users u
         WHERE u.email = $1`,
        [email.toLowerCase()],
      );

      const user = rows[0];

      // Guard: user not found or account locked
      if (!user || !user.is_active) {
        return reply.code(401).send({
          code: 'AUTH_REQUIRED',
          message: 'Invalid credentials',
          timestamp: new Date().toISOString(),
        });
      }

      if (user.locked_until && new Date(user.locked_until as string) > new Date()) {
        return reply.code(401).send({
          code: 'AUTH_REQUIRED',
          message: 'Account temporarily locked. Try again later.',
          timestamp: new Date().toISOString(),
        });
      }

      // Verify password
      const passwordMatch = await bcrypt.compare(password, user.password_hash as string);
      if (!passwordMatch) {
        // Increment failed login count; lock after 5 attempts
        const newFailCount = (user.failed_login_count as number) + 1;
        const lockUntil = newFailCount >= 5
          ? new Date(Date.now() + 15 * 60 * 1000) // 15 min lockout
          : null;

        await pool.query(
          `UPDATE users SET failed_login_count = $1, locked_until = $2 WHERE id = $3`,
          [newFailCount, lockUntil, user.id],
        );

        return reply.code(401).send({
          code: 'AUTH_REQUIRED',
          message: 'Invalid credentials',
          timestamp: new Date().toISOString(),
        });
      }

      // Reset failed login count on success
      await pool.query(
        `UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = NOW() WHERE id = $1`,
        [user.id],
      );

      // Determine effective store
      const effectiveStoreId = storeId ?? (user.primary_store_id as string);
      const role = ROLE_REGISTRY[user.role_id as keyof typeof ROLE_REGISTRY];

      // Fetch authorized store IDs for multi-store roles
      const { rows: storeRows } = await pool.query<{ store_id: string }>(
        `SELECT store_id FROM user_store_access WHERE user_id = $1`,
        [user.id],
      );
      const storeIds = storeRows.map((r) => r.store_id);
      if (effectiveStoreId && !storeIds.includes(effectiveStoreId)) {
        storeIds.push(effectiveStoreId);
      }

      // Generate token IDs
      const accessJti = nanoid(32);
      const refreshJti = nanoid(32);
      const sessionId = nanoid(16);
      const expiresAt = new Date(Date.now() + role.sessionTimeoutSeconds * 1000);

      // Create JWT payload
      const jwtPayload: Omit<JWTPayload, 'iat' | 'exp'> = {
        sub: user.id as string,
        email: user.email as string,
        role: user.role_id as JWTPayload['role'],
        storeId: effectiveStoreId,
        storeIds,
        departmentId: user.department_id as string | undefined,
        regionId: user.region_id as string | undefined,
        sessionId,
        mfaVerified: false, // Set true after MFA step if required
        jti: accessJti,
      };

      // Sign access token
      const accessToken = fastify.jwt.sign(jwtPayload, {
        expiresIn: role.sessionTimeoutSeconds,
      });

      // Sign refresh token (longer lived)
      const refreshToken = fastify.jwt.sign(
        { sub: user.id as string, jti: refreshJti, type: 'refresh' },
        { expiresIn: 7 * 24 * 3600 }, // 7 days
      );

      // Persist session to PostgreSQL
      await pool.query(
        `INSERT INTO sessions
           (user_id, store_id, role_id, access_token_jti, refresh_token_jti,
            ip_address, user_agent, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          user.id,
          effectiveStoreId,
          user.role_id,
          accessJti,
          refreshJti,
          request.ip,
          request.headers['user-agent'] ?? 'unknown',
          expiresAt,
        ],
      );

      // Cache session in Redis for fast validation
      const redis = createRedisClient();
      await redis.setex(
        `session:${accessJti}`,
        role.sessionTimeoutSeconds,
        JSON.stringify({ userId: user.id, roleId: user.role_id, storeId: effectiveStoreId }),
      );

      const tokens: AuthTokens = {
        accessToken,
        refreshToken,
        expiresIn: role.sessionTimeoutSeconds,
        tokenType: 'Bearer',
      };

      return reply.code(200).send({
        tokens,
        user: {
          id: user.id,
          email: user.email,
          displayName: user.display_name,
          roleId: user.role_id,
          storeId: effectiveStoreId,
          permissions: PERMISSION_MATRIX[user.role_id as keyof typeof PERMISSION_MATRIX],
          mfaRequired: role.mfaRequired && !(user.mfa_enabled as boolean),
        },
      });
    },
  );

  /**
   * POST /api/v1/auth/logout
   * Revokes current session token
   */
  fastify.post(
    '/logout',
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const payload = request.user as JWTPayload;
      const pool = createPgPool();
      const redis = createRedisClient();

      // Revoke session in DB
      await pool.query(
        `UPDATE sessions SET status = 'logged_out' WHERE access_token_jti = $1`,
        [payload.jti],
      );

      // Add to Redis revoked set with TTL = token expiry
      const ttl = payload.exp - Math.floor(Date.now() / 1000);
      if (ttl > 0) {
        await redis.setex(`revoked:${payload.jti}`, ttl, '1');
      }

      // Remove session cache
      await redis.del(`session:${payload.jti}`);

      return reply.code(200).send({ message: 'Logged out successfully' });
    },
  );

  /**
   * POST /api/v1/auth/refresh
   * Issues new access token using refresh token
   */
  fastify.post<{ Body: RefreshBody }>(
    '/refresh',
    {},
    async (request: FastifyRequest<{ Body: RefreshBody }>, reply: FastifyReply) => {
      const body = RefreshSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          code: 'VALIDATION_ERROR',
          message: 'Refresh token is required',
          timestamp: new Date().toISOString(),
        });
      }

      try {
        const decoded = fastify.jwt.verify(body.data.refreshToken) as {
          sub: string;
          jti: string;
          type: string;
        };

        if (decoded.type !== 'refresh') {
          throw new Error('Not a refresh token');
        }

        // Verify session exists
        const pool = createPgPool();
        const { rows } = await pool.query(
          `SELECT s.*, u.role_id, u.primary_store_id, u.department_id, u.region_id, u.email
           FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.refresh_token_jti = $1 AND s.status = 'active' AND s.expires_at > NOW()`,
          [decoded.jti],
        );

        if (rows.length === 0) {
          return reply.code(401).send({
            code: 'AUTH_TOKEN_EXPIRED',
            message: 'Refresh token expired or revoked',
            timestamp: new Date().toISOString(),
          });
        }

        const session = rows[0];
        const role = ROLE_REGISTRY[session.role_id as keyof typeof ROLE_REGISTRY];
        const newJti = nanoid(32);

        // New access token
        const newPayload: Omit<JWTPayload, 'iat' | 'exp'> = {
          sub: decoded.sub,
          email: session.email as string,
          role: session.role_id as JWTPayload['role'],
          storeId: session.store_id as string,
          storeIds: [session.store_id as string],
          departmentId: session.department_id as string | undefined,
          regionId: session.region_id as string | undefined,
          sessionId: session.id as string,
          mfaVerified: session.mfa_verified as boolean,
          jti: newJti,
        };

        const newAccessToken = fastify.jwt.sign(newPayload, {
          expiresIn: role.sessionTimeoutSeconds,
        });

        // Update session with new JTI
        await pool.query(
          `UPDATE sessions SET access_token_jti = $1, updated_at = NOW() WHERE id = $2`,
          [newJti, session.id],
        );

        // Cache new session in Redis
        const redis = createRedisClient();
        await redis.setex(
          `session:${newJti}`,
          role.sessionTimeoutSeconds,
          JSON.stringify({ userId: decoded.sub, roleId: session.role_id, storeId: session.store_id }),
        );

        return reply.code(200).send({
          accessToken: newAccessToken,
          expiresIn: role.sessionTimeoutSeconds,
          tokenType: 'Bearer',
        });
      } catch {
        return reply.code(401).send({
          code: 'AUTH_INVALID_TOKEN',
          message: 'Invalid refresh token',
          timestamp: new Date().toISOString(),
        });
      }
    },
  );

  /**
   * GET /api/v1/auth/me
   * Returns current authenticated user's profile
   */
  fastify.get(
    '/me',
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const userCtx = request.userContext;
      return reply.code(200).send({
        userId: userCtx.userId,
        email: userCtx.email,
        roleId: userCtx.roleId,
        storeId: userCtx.storeId,
        storeIds: userCtx.storeIds,
        permissions: userCtx.permissions,
        sessionExpiresAt: userCtx.sessionExpiresAt,
        mfaVerified: userCtx.mfaVerified,
      });
    },
  );
}
