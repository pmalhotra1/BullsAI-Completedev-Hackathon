/**
 * Admin Routes — User & Role Management
 * GET    /api/v1/admin/users              list users (users:read)
 * GET    /api/v1/admin/users/:userId      get user profile (users:read)
 * POST   /api/v1/admin/users              create user (users:manage)
 * PATCH  /api/v1/admin/users/:userId      update role / store / status (users:manage)
 * DELETE /api/v1/admin/users/:userId      deactivate user (users:manage)
 * GET    /api/v1/admin/roles              list role registry + permission matrix
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import bcrypt from 'bcrypt';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { ROLE_REGISTRY, PERMISSION_MATRIX } from '@saks/shared-types';
import type { RoleId } from '@saks/shared-types';

import { authenticate } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { createPgPool } from '../config/database.js';

// ─── Schemas ──────────────────────────────────────────────────────────────────

const CreateUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  displayName: z.string().min(1).max(100),
  roleId: z.enum([
    'trainee', 'associate', 'senior_associate',
    'department_manager', 'store_manager', 'regional_manager', 'system_admin',
  ]),
  primaryStoreId: z.string().uuid(),
  departmentId: z.string().uuid().optional(),
  regionId: z.string().uuid().optional(),
});

const UpdateUserSchema = z.object({
  roleId: z.enum([
    'trainee', 'associate', 'senior_associate',
    'department_manager', 'store_manager', 'regional_manager', 'system_admin',
  ]).optional(),
  primaryStoreId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  regionId: z.string().uuid().optional(),
  isActive: z.boolean().optional(),
  displayName: z.string().min(1).max(100).optional(),
});

const ListUsersQuerySchema = z.object({
  roleId: z.string().optional(),
  storeId: z.string().optional(),
  isActive: z.coerce.boolean().optional(),
  page: z.coerce.number().min(1).default(1),
  pageSize: z.coerce.number().min(1).max(100).default(25),
});

type CreateUserBody = z.infer<typeof CreateUserSchema>;
type UpdateUserBody = z.infer<typeof UpdateUserSchema>;

// ─── Admin Route Plugin ───────────────────────────────────────────────────────

export async function adminRoutes(fastify: FastifyInstance): Promise<void> {

  /**
   * GET /api/v1/admin/users
   * Paginated user list with role/store/status filters.
   * Requires: users:read
   */
  fastify.get(
    '/users',
    { preHandler: [authenticate, requirePermission('users:read')] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const queryParse = ListUsersQuerySchema.safeParse(request.query);
      if (!queryParse.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', details: queryParse.error.flatten() });
      }

      const { roleId, storeId, isActive, page, pageSize } = queryParse.data;
      const pool = createPgPool();
      const offset = (page - 1) * pageSize;

      // Dynamic WHERE clauses
      const conditions: string[] = [];
      const params: unknown[] = [];
      let idx = 1;

      if (roleId) { conditions.push(`u.role_id = $${idx++}`); params.push(roleId); }
      if (storeId) { conditions.push(`u.primary_store_id = $${idx++}`); params.push(storeId); }
      if (isActive !== undefined) { conditions.push(`u.is_active = $${idx++}`); params.push(isActive); }

      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      params.push(pageSize, offset);

      const { rows } = await pool.query(
        `SELECT u.id, u.email, u.display_name, u.role_id, u.primary_store_id,
                u.department_id, u.region_id, u.is_active,
                u.created_at, u.last_login_at
         FROM users u
         ${where}
         ORDER BY u.created_at DESC
         LIMIT $${idx++} OFFSET $${idx}`,
        params,
      );

      // Count total for pagination
      const countParams = params.slice(0, params.length - 2);
      const { rows: countRows } = await pool.query(
        `SELECT COUNT(*) AS total FROM users u ${where}`,
        countParams,
      );

      return reply.code(200).send({
        users: rows,
        pagination: {
          page,
          pageSize,
          total: parseInt(countRows[0]?.total as string ?? '0'),
          totalPages: Math.ceil(parseInt(countRows[0]?.total as string ?? '0') / pageSize),
        },
      });
    },
  );

  /**
   * GET /api/v1/admin/users/:userId
   * Single user profile with store access list.
   * Requires: users:read
   */
  fastify.get<{ Params: { userId: string } }>(
    '/users/:userId',
    { preHandler: [authenticate, requirePermission('users:read')] },
    async (request, reply) => {
      const { userId } = request.params;
      const pool = createPgPool();

      const { rows } = await pool.query(
        `SELECT u.id, u.email, u.display_name, u.role_id, u.primary_store_id,
                u.department_id, u.region_id, u.is_active, u.mfa_enabled,
                u.created_at, u.last_login_at, u.failed_login_count
         FROM users u WHERE u.id = $1`,
        [userId],
      );

      if (rows.length === 0) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'User not found' });
      }

      const { rows: storeRows } = await pool.query(
        `SELECT store_id, granted_by, created_at FROM user_store_access WHERE user_id = $1`,
        [userId],
      );

      return reply.code(200).send({ ...rows[0], storeAccess: storeRows });
    },
  );

  /**
   * POST /api/v1/admin/users
   * Create a new user account.
   * Requires: users:manage
   */
  fastify.post<{ Body: CreateUserBody }>(
    '/users',
    { preHandler: [authenticate, requirePermission('users:manage')] },
    async (request, reply) => {
      const body = CreateUserSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', details: body.error.flatten() });
      }

      const { email, password, displayName, roleId, primaryStoreId, departmentId, regionId } = body.data;
      const pool = createPgPool();

      // Prevent privilege escalation: cannot create role above own level
      const actorRole = ROLE_REGISTRY[request.userContext.roleId as RoleId];
      const targetRole = ROLE_REGISTRY[roleId as RoleId];
      if (targetRole.level >= actorRole.level) {
        return reply.code(403).send({
          code: 'PERMISSION_DENIED',
          message: 'Cannot create a user with equal or higher role level',
          timestamp: new Date().toISOString(),
        });
      }

      // Check email uniqueness
      const { rows: existing } = await pool.query(
        `SELECT id FROM users WHERE email = $1`,
        [email.toLowerCase()],
      );
      if (existing.length > 0) {
        return reply.code(409).send({ code: 'CONFLICT', message: 'Email already registered' });
      }

      const userId = nanoid(20);
      const passwordHash = await bcrypt.hash(password, 12);

      await pool.query(
        `INSERT INTO users
           (id, email, display_name, password_hash, role_id,
            primary_store_id, department_id, region_id, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)`,
        [userId, email.toLowerCase(), displayName, passwordHash,
          roleId, primaryStoreId, departmentId ?? null, regionId ?? null],
      );

      // Grant store access
      await pool.query(
        `INSERT INTO user_store_access (user_id, store_id, granted_by)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [userId, primaryStoreId, request.userContext.userId],
      );

      // Audit log
      await pool.query(
        `INSERT INTO audit_logs (user_id, action, resource_type, resource_id, metadata)
         VALUES ($1, 'user.created', 'user', $2, $3)`,
        [request.userContext.userId, userId, JSON.stringify({ roleId, storeId: primaryStoreId })],
      );

      return reply.code(201).send({ userId, email: email.toLowerCase(), roleId });
    },
  );

  /**
   * PATCH /api/v1/admin/users/:userId
   * Update user role, store assignment, or active status.
   * Requires: users:manage
   */
  fastify.patch<{ Params: { userId: string }; Body: UpdateUserBody }>(
    '/users/:userId',
    { preHandler: [authenticate, requirePermission('users:manage')] },
    async (request, reply) => {
      const { userId } = request.params;
      const body = UpdateUserSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', details: body.error.flatten() });
      }

      const updates = body.data;
      if (Object.keys(updates).length === 0) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'No fields to update' });
      }

      const pool = createPgPool();

      // Verify target user exists
      const { rows } = await pool.query(`SELECT role_id FROM users WHERE id = $1`, [userId]);
      if (rows.length === 0) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'User not found' });
      }

      // Privilege escalation guard
      if (updates.roleId) {
        const actorRole = ROLE_REGISTRY[request.userContext.roleId as RoleId];
        const newRole = ROLE_REGISTRY[updates.roleId as RoleId];
        if (newRole.level >= actorRole.level) {
          return reply.code(403).send({
            code: 'PERMISSION_DENIED',
            message: 'Cannot assign role equal to or higher than your own',
          });
        }
      }

      // Build SET clause dynamically
      const setClauses: string[] = [];
      const params: unknown[] = [];
      let idx = 1;

      if (updates.roleId !== undefined) { setClauses.push(`role_id = $${idx++}`); params.push(updates.roleId); }
      if (updates.primaryStoreId !== undefined) { setClauses.push(`primary_store_id = $${idx++}`); params.push(updates.primaryStoreId); }
      if (updates.departmentId !== undefined) { setClauses.push(`department_id = $${idx++}`); params.push(updates.departmentId); }
      if (updates.regionId !== undefined) { setClauses.push(`region_id = $${idx++}`); params.push(updates.regionId); }
      if (updates.isActive !== undefined) { setClauses.push(`is_active = $${idx++}`); params.push(updates.isActive); }
      if (updates.displayName !== undefined) { setClauses.push(`display_name = $${idx++}`); params.push(updates.displayName); }
      setClauses.push(`updated_at = NOW()`);
      params.push(userId);

      await pool.query(
        `UPDATE users SET ${setClauses.join(', ')} WHERE id = $${idx}`,
        params,
      );

      await pool.query(
        `INSERT INTO audit_logs (user_id, action, resource_type, resource_id, metadata)
         VALUES ($1, 'user.updated', 'user', $2, $3)`,
        [request.userContext.userId, userId, JSON.stringify(updates)],
      );

      return reply.code(200).send({ message: 'User updated successfully', userId });
    },
  );

  /**
   * DELETE /api/v1/admin/users/:userId
   * Soft-deactivate a user account (no hard delete).
   * Requires: users:manage
   */
  fastify.delete<{ Params: { userId: string } }>(
    '/users/:userId',
    { preHandler: [authenticate, requirePermission('users:manage')] },
    async (request, reply) => {
      const { userId } = request.params;

      // Cannot deactivate yourself
      if (userId === request.userContext.userId) {
        return reply.code(400).send({ code: 'BAD_REQUEST', message: 'Cannot deactivate your own account' });
      }

      const pool = createPgPool();
      const { rowCount } = await pool.query(
        `UPDATE users SET is_active = false, updated_at = NOW() WHERE id = $1 AND is_active = true`,
        [userId],
      );

      if (rowCount === 0) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'User not found or already inactive' });
      }

      // Invalidate all active sessions
      await pool.query(
        `UPDATE sessions SET status = 'revoked' WHERE user_id = $1 AND status = 'active'`,
        [userId],
      );

      await pool.query(
        `INSERT INTO audit_logs (user_id, action, resource_type, resource_id, metadata)
         VALUES ($1, 'user.deactivated', 'user', $2, $3)`,
        [request.userContext.userId, userId, JSON.stringify({ reason: 'admin_action' })],
      );

      return reply.code(200).send({ message: 'User deactivated', userId });
    },
  );

  /**
   * GET /api/v1/admin/roles
   * Returns full role registry with permission matrix.
   * Requires: users:read
   */
  fastify.get(
    '/roles',
    { preHandler: [authenticate, requirePermission('users:read')] },
    async (_request, reply) => {
      const roles = Object.values(ROLE_REGISTRY).map((role) => ({
        ...role,
        permissions: PERMISSION_MATRIX[role.id],
      }));
      return reply.code(200).send({ roles });
    },
  );
}
