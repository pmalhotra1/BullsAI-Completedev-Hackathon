/**
 * RBAC Middleware
 * Role-based access control enforcement for API routes.
 * Validates permissions, store access, and role levels.
 */

import type { FastifyRequest, FastifyReply } from 'fastify';
import type { PermissionResource, RoleId } from '@saks/shared-types';
import { RATE_LIMIT_BY_ROLE } from '@saks/shared-types';
import { permissionEngine, piiDetector } from '@saks/rbac-engine';

import { createRedisClient } from '../config/database.js';

// ─── RBAC Guard Factory ───────────────────────────────────────────────────────

/**
 * Creates a preHandler that enforces required permissions.
 * Usage: preHandler: [authenticate, requirePermission('inventory:read')]
 */
export function requirePermission(resource: PermissionResource) {
  return async function rbacGuard(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const userCtx = request.userContext;
    if (!userCtx) {
      return reply.code(401).send({
        code: 'AUTH_REQUIRED',
        message: 'Authentication required',
        timestamp: new Date().toISOString(),
      });
    }

    const result = permissionEngine.hasPermission(userCtx, resource);
    if (!result.granted) {
      return reply.code(403).send({
        code: 'PERMISSION_DENIED',
        message: `Access denied: ${result.reason}`,
        timestamp: new Date().toISOString(),
      });
    }
  };
}

/**
 * Creates a preHandler that enforces minimum role level.
 */
export function requireRoleLevel(minimumLevel: number) {
  return async function roleLevelGuard(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const userCtx = request.userContext;
    if (!userCtx) {
      return reply.code(401).send({
        code: 'AUTH_REQUIRED',
        message: 'Authentication required',
        timestamp: new Date().toISOString(),
      });
    }

    if (!permissionEngine.meetsMinimumLevel(userCtx.roleId, minimumLevel)) {
      return reply.code(403).send({
        code: 'PERMISSION_DENIED',
        message: `This action requires a higher privilege level`,
        timestamp: new Date().toISOString(),
      });
    }
  };
}

/**
 * Validates that user can access a specific store's resources.
 * Reads storeId from request params or body.
 */
export async function validateStoreAccess(
  request: FastifyRequest<{ Params?: { storeId?: string }; Body?: { storeId?: string } }>,
  reply: FastifyReply,
): Promise<void> {
  const userCtx = request.userContext;
  const targetStoreId =
    (request.params as { storeId?: string })?.storeId ??
    (request.body as { storeId?: string })?.storeId;

  if (!targetStoreId) return; // No store restriction needed

  const result = permissionEngine.canAccessStore(userCtx, targetStoreId);
  if (!result.granted) {
    return reply.code(403).send({
      code: 'STORE_ACCESS_DENIED',
      message: `Access denied to store ${targetStoreId}: ${result.reason}`,
      timestamp: new Date().toISOString(),
    });
  }
}

// ─── Role-Based Rate Limiter ──────────────────────────────────────────────────

/**
 * Dynamic rate limiter based on user role.
 * Returns the rate limit for the authenticated user's role.
 */
export async function getRoleLimitKey(request: FastifyRequest): Promise<string> {
  const userCtx = request.userContext;
  if (!userCtx) return request.ip;
  return `rate:${userCtx.userId}`;
}

export function getRoleRateLimit(roleId: RoleId): number {
  return RATE_LIMIT_BY_ROLE[roleId] ?? 20;
}

// ─── PII Detection Middleware (Layer 1 - API Gateway) ────────────────────────

/**
 * Scans incoming request body for PII before processing.
 * Adds piiDetected flag to request and optionally blocks.
 */
export async function detectRequestPII(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const body = request.body;
  if (!body || typeof body !== 'object') return;

  // Check the query text field for PII
  const text = (body as { text?: string }).text;
  if (!text) return;

  if (piiDetector.hasPII(text)) {
    // Log PII detection attempt (without storing the PII)
    const redis = createRedisClient();
    await redis.incr(`pii:detected:${new Date().toISOString().slice(0, 10)}`);

    // Scrub PII from the body before passing to handlers
    (request.body as { text?: string }).text = piiDetector.redact(text);
    request.log.warn({ userId: request.userContext?.userId }, 'PII detected and redacted in request');
  }
}
