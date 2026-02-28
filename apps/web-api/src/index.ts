/**
 * Web API Gateway - Entry Point
 * Store Associate Knowledge System
 * Phase 1: Core Infrastructure + RBAC Foundation
 */

import 'dotenv/config';
import Fastify from 'fastify';
import FastifyJWT from '@fastify/jwt';
import FastifyHelmet from '@fastify/helmet';
import FastifyCORS from '@fastify/cors';
import FastifyRateLimit from '@fastify/rate-limit';
import FastifySwagger from '@fastify/swagger';
import FastifySwaggerUI from '@fastify/swagger-ui';

import { createPgPool, createRedisClient, closeConnections, checkPgHealth, checkRedisHealth } from './config/database.js';
import { authRoutes } from './routes/auth.js';
import { queryRoutes } from './routes/query.js';
import { adminRoutes } from './routes/admin.js';
import { sessionRoutes } from './routes/sessions.js';
import { auditRoutes } from './routes/audit.js';
import { analyticsRoutes } from './routes/analytics.js';
import { safetyRoutes } from './routes/safety.js';
import { ingestionRoutes } from './routes/ingestion.js';

// ─── Bootstrap ────────────────────────────────────────────────────────────────

const PORT = parseInt(process.env['APP_PORT'] ?? '3000');
const HOST = process.env['APP_HOST'] ?? '0.0.0.0';
const LOG_LEVEL = process.env['LOG_LEVEL'] ?? 'info';
const IS_PROD = process.env['NODE_ENV'] === 'production';

async function bootstrap(): Promise<void> {
  // Create Fastify instance with JSON logger
  const app = Fastify({
    logger: {
      level: LOG_LEVEL,
      ...(IS_PROD
        ? {}
        : {
            transport: {
              target: 'pino-pretty',
              options: { colorize: true, translateTime: 'HH:MM:ss' },
            },
          }),
      // Route logs to JSON file
      file: `${process.env['LOG_DIR'] ?? './logs'}/web-api.log`,
    },
    trustProxy: true,
    requestIdHeader: 'x-request-id',
    requestIdLogLabel: 'requestId',
  });

  // ─── Plugins ────────────────────────────────────────────────────────────────

  // Security headers
  await app.register(FastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
      },
    },
  });

  // CORS
  await app.register(FastifyCORS, {
    origin: IS_PROD ? ['https://store-associate.internal'] : true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  });

  // JWT
  const jwtSecret = process.env['JWT_SECRET'];
  if (!jwtSecret) throw new Error('JWT_SECRET environment variable is required');

  await app.register(FastifyJWT, {
    secret: jwtSecret,
    sign: { algorithm: 'HS256' },
  });

  // Rate limiting (base limits; role-specific limits in middleware)
  await app.register(FastifyRateLimit, {
    max: 100,
    timeWindow: '1 minute',
    allowList: ['127.0.0.1'],
    errorResponseBuilder: () => ({
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests. Please slow down.',
      timestamp: new Date().toISOString(),
    }),
  });

  // OpenAPI/Swagger
  await app.register(FastifySwagger, {
    openapi: {
      info: {
        title: 'Store Associate Knowledge System API',
        description: 'Multi-agent retail assistant API with RBAC, RAG, and safety guardrails',
        version: '1.0.0',
      },
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
      tags: [
        { name: 'Authentication', description: 'Auth endpoints' },
        { name: 'Query', description: 'Agent query endpoints' },
        { name: 'Admin', description: 'User and role management (users:read / users:manage)' },
        { name: 'Sessions', description: 'Active session management' },
        { name: 'Audit', description: 'Compliance audit logs and PII events (dept_manager+)' },
        { name: 'Analytics', description: 'Store and agent performance metrics' },
        { name: 'Safety', description: 'Safety escalation queue management (dept_manager+)' },
        { name: 'Ingestion', description: 'RAG pipeline document ingestion triggers (system_admin)' },
        { name: 'Health', description: 'System health endpoints' },
      ],
    },
  });

  await app.register(FastifySwaggerUI, {
    routePrefix: '/docs',
    uiConfig: { docExpansion: 'list' },
  });

  // ─── Routes ──────────────────────────────────────────────────────────────────

  // Health check (no auth required)
  app.get(
    '/health',
    { schema: { tags: ['Health'], summary: 'System health check' } },
    async (_request, reply) => {
      const [pgOk, redisOk] = await Promise.all([checkPgHealth(), checkRedisHealth()]);

      const status = pgOk && redisOk ? 'healthy' : 'degraded';
      const httpCode = status === 'healthy' ? 200 : 503;

      return reply.code(httpCode).send({
        status,
        version: '1.0.0',
        timestamp: new Date().toISOString(),
        services: {
          postgresql: pgOk ? 'up' : 'down',
          redis: redisOk ? 'up' : 'down',
          coordinator: 'unknown', // checked via /api/v1/query
        },
      });
    },
  );

  // Readiness probe (for Kubernetes)
  app.get('/ready', async (_request, reply) => {
    const pgOk = await checkPgHealth();
    return reply.code(pgOk ? 200 : 503).send({ ready: pgOk });
  });

  // API Routes with prefix
  await app.register(authRoutes,      { prefix: '/api/v1/auth' });
  await app.register(queryRoutes,     { prefix: '/api/v1/query' });
  await app.register(adminRoutes,     { prefix: '/api/v1/admin' });
  await app.register(sessionRoutes,   { prefix: '/api/v1/sessions' });
  await app.register(auditRoutes,     { prefix: '/api/v1/audit' });
  await app.register(analyticsRoutes, { prefix: '/api/v1/analytics' });
  await app.register(safetyRoutes,    { prefix: '/api/v1/safety' });
  await app.register(ingestionRoutes, { prefix: '/api/v1/ingestion' });

  // ─── 404 Handler ─────────────────────────────────────────────────────────────

  app.setNotFoundHandler((_request, reply) => {
    return reply.code(404).send({
      code: 'NOT_FOUND',
      message: 'Route not found',
      timestamp: new Date().toISOString(),
    });
  });

  // ─── Error Handler ────────────────────────────────────────────────────────────

  app.setErrorHandler((error, _request, reply) => {
    app.log.error(error);

    if (error.statusCode === 429) {
      return reply.code(429).send({
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests',
        timestamp: new Date().toISOString(),
      });
    }

    return reply.code(error.statusCode ?? 500).send({
      code: 'INTERNAL_ERROR',
      message: IS_PROD ? 'An internal error occurred' : error.message,
      timestamp: new Date().toISOString(),
    });
  });

  // ─── Startup ──────────────────────────────────────────────────────────────────

  // Initialize DB connections eagerly
  createPgPool();
  createRedisClient();

  await app.listen({ port: PORT, host: HOST });
  app.log.info(`Store Associate Knowledge System API started on ${HOST}:${PORT}`);
  app.log.info(`Swagger docs: http://localhost:${PORT}/docs`);

  // ─── Graceful Shutdown ────────────────────────────────────────────────────────

  const shutdown = async (): Promise<void> => {
    app.log.warn('Shutting down gracefully...');
    await app.close();
    await closeConnections();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

bootstrap().catch((err: unknown) => {
  console.error('Failed to start application:', err);
  process.exit(1);
});
