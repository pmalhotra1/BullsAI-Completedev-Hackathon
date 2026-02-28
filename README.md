# Store Associate Knowledge System (SAKS)

> Multi-agent AI assistant for retail store associates (Home Depot/Lowe's style)

## Architecture Overview

```
store-associate-knowledge-system/
├── apps/
│   ├── web-api/              ← Fastify REST API Gateway (Port 3000)
│   └── coordinator-service/  ← LangGraph Coordinator (Port 4000)
├── packages/
│   ├── shared-types/         ← TypeScript type definitions
│   └── rbac-engine/          ← Permission engine + PII detector
├── data/schemas/             ← PostgreSQL init SQL
├── infrastructure/docker/    ← Docker Compose for local dev
└── scripts/setup/            ← Bootstrap scripts
```

## Phase 1 Deliverables

- ✅ **Monorepo** with pnpm workspaces
- ✅ **Shared Types** — RBAC roles, permissions, agent types, query/response shapes
- ✅ **RBAC Engine** — 7-tier role hierarchy, permission evaluation, store isolation, PII detection
- ✅ **PostgreSQL Schema** — Users, sessions, audit logs, query history, safety escalations
- ✅ **Web API** — Fastify + JWT auth + RBAC middleware + role-filtered query endpoint
- ✅ **Coordinator Service** — LangGraph state graph with role-aware routing and Human-in-the-Loop

## Quick Start

```bash
# 1. Setup (creates .env, installs deps, starts Docker services)
bash scripts/setup/init.sh

# 2. Add your API keys to .env
# Required: JWT_SECRET, OPENAI_API_KEY

# 3. Start all services in dev mode
pnpm dev
```

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Runtime | Node.js 20 + TypeScript |
| API Gateway | Fastify 4 |
| Agent Framework | LangGraph 0.2 |
| Auth | JWT (HS256) |
| Primary DB | PostgreSQL 15 |
| Cache/State | Redis 7 |
| Document Store | MongoDB 7 |
| Search | Elasticsearch 8 |
| Vector DB | Pinecone |
| LLM | OpenAI GPT-4o |

## API Endpoints (Phase 1)

```
POST /api/v1/auth/login          Login with email/password
POST /api/v1/auth/logout         Revoke session
POST /api/v1/auth/refresh        Refresh access token
GET  /api/v1/auth/me             Get current user profile

POST /api/v1/query               Submit natural language query
GET  /api/v1/query/history       Get query history
POST /api/v1/query/:id/feedback  Submit response feedback

GET  /health                     Health check
GET  /ready                      Readiness probe
GET  /docs                       Swagger UI
```

## RBAC Roles

| Role | Level | Store Access |
|------|-------|-------------|
| trainee | 1 | single |
| associate | 2 | single |
| senior_associate | 3 | single |
| department_manager | 4 | department |
| store_manager | 5 | single (full) |
| regional_manager | 6 | region |
| system_admin | 7 | all |

## Agent System (LangGraph)

```
Query → Router → [Product|Inventory|Safety|Policy|Training|Fallback]
                      ↑
              Human-in-the-Loop (safety-critical queries)
```

## Environment Variables

Copy `.env.example` to `.env` and configure:
- `JWT_SECRET` — Required, min 32 chars
- `OPENAI_API_KEY` — Required for LLM routing
- `DATABASE_URL` — PostgreSQL connection string
- `REDIS_URL` — Redis connection string
