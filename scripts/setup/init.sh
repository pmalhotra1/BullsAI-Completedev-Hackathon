#!/usr/bin/env bash
# =============================================================================
# Store Associate Knowledge System - Local Dev Bootstrap
# Usage: bash scripts/setup/init.sh
# =============================================================================
set -euo pipefail

echo "========================================"
echo " SAKS - Local Development Setup"
echo "========================================"

# ── Check prerequisites ────────────────────────────────────────────────────────
check_command() {
  if ! command -v "$1" &>/dev/null; then
    echo "ERROR: '$1' is required but not installed." >&2
    exit 1
  fi
}

check_command node
check_command pnpm
check_command docker
check_command docker-compose

NODE_VERSION=$(node -v | sed 's/v//' | cut -d'.' -f1)
if [ "$NODE_VERSION" -lt 20 ]; then
  echo "ERROR: Node.js 20+ required. Found: $(node -v)" >&2
  exit 1
fi

echo "✓ Prerequisites check passed"

# ── Copy env file ─────────────────────────────────────────────────────────────
if [ ! -f ".env" ]; then
  cp .env.example .env
  echo "✓ Created .env from .env.example"
  echo "  → Please update JWT_SECRET and API keys in .env before running"
else
  echo "✓ .env already exists (skipped)"
fi

# ── Install dependencies ───────────────────────────────────────────────────────
echo "Installing dependencies..."
pnpm install
echo "✓ Dependencies installed"

# ── Create logs directory ──────────────────────────────────────────────────────
mkdir -p logs
echo "✓ Logs directory created"

# ── Start local services ───────────────────────────────────────────────────────
echo "Starting Docker services..."
docker-compose -f infrastructure/docker/docker-compose.yml up -d \
  postgres redis mongodb elasticsearch zookeeper kafka

echo "Waiting for PostgreSQL to be ready..."
MAX_RETRIES=30
COUNT=0
until docker exec saks-postgres pg_isready -U postgres &>/dev/null 2>&1; do
  COUNT=$((COUNT + 1))
  if [ "$COUNT" -ge "$MAX_RETRIES" ]; then
    echo "ERROR: PostgreSQL did not become ready in time" >&2
    exit 1
  fi
  sleep 2
done
echo "✓ PostgreSQL is ready"

echo "Waiting for Redis to be ready..."
COUNT=0
until docker exec saks-redis redis-cli ping &>/dev/null 2>&1; do
  COUNT=$((COUNT + 1))
  if [ "$COUNT" -ge "$MAX_RETRIES" ]; then
    echo "ERROR: Redis did not become ready in time" >&2
    exit 1
  fi
  sleep 2
done
echo "✓ Redis is ready"

# ── Build packages ─────────────────────────────────────────────────────────────
echo "Building shared packages..."
pnpm --filter @saks/shared-types build
pnpm --filter @saks/rbac-engine build
echo "✓ Packages built"

echo ""
echo "========================================"
echo " Setup Complete!"
echo "========================================"
echo ""
echo " Next steps:"
echo "   1. Update JWT_SECRET in .env"
echo "   2. Add OPENAI_API_KEY to .env"
echo "   3. Run: pnpm dev"
echo ""
echo " Services:"
echo "   Web API:      http://localhost:3000"
echo "   API Docs:     http://localhost:3000/docs"
echo "   Coordinator:  http://localhost:4000"
echo "   PostgreSQL:   localhost:5432"
echo "   Redis:        localhost:6379"
echo ""
