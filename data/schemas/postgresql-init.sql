-- =============================================================================
-- PostgreSQL Schema - Store Associate Knowledge System
-- Phase 1: Core Infrastructure + RBAC Foundation
-- =============================================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm"; -- for full-text trigram search

-- =============================================================================
-- ENUM Types
-- =============================================================================

CREATE TYPE role_id AS ENUM (
  'trainee',
  'associate',
  'senior_associate',
  'department_manager',
  'store_manager',
  'regional_manager',
  'system_admin'
);

CREATE TYPE store_access_scope AS ENUM ('single', 'department', 'region', 'all');

CREATE TYPE session_status AS ENUM ('active', 'expired', 'revoked', 'logged_out');

CREATE TYPE audit_action AS ENUM (
  'login', 'logout', 'query', 'role_change', 'permission_denied',
  'pii_detected', 'safety_escalation', 'store_access', 'data_export',
  'user_created', 'user_updated', 'user_deleted', 'token_refresh',
  'mfa_verified', 'mfa_failed'
);

CREATE TYPE audit_severity AS ENUM ('info', 'warning', 'critical');

-- =============================================================================
-- Stores Table
-- =============================================================================

CREATE TABLE stores (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  store_code   VARCHAR(20) UNIQUE NOT NULL,
  name         VARCHAR(255) NOT NULL,
  region_id    UUID,
  address      TEXT,
  city         VARCHAR(100),
  state        VARCHAR(50),
  country      VARCHAR(50) DEFAULT 'US',
  timezone     VARCHAR(50) DEFAULT 'America/New_York',
  is_active    BOOLEAN DEFAULT TRUE,
  metadata     JSONB DEFAULT '{}',
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_stores_region ON stores(region_id);
CREATE INDEX idx_stores_code ON stores(store_code);

-- =============================================================================
-- Regions Table
-- =============================================================================

CREATE TABLE regions (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  region_code  VARCHAR(20) UNIQUE NOT NULL,
  name         VARCHAR(255) NOT NULL,
  country      VARCHAR(50) DEFAULT 'US',
  is_active    BOOLEAN DEFAULT TRUE,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW()
);

-- Add FK after both tables exist
ALTER TABLE stores ADD CONSTRAINT fk_stores_region
  FOREIGN KEY (region_id) REFERENCES regions(id) ON DELETE SET NULL;

-- =============================================================================
-- Departments Table
-- =============================================================================

CREATE TABLE departments (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  store_id     UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  dept_code    VARCHAR(20) NOT NULL,
  name         VARCHAR(255) NOT NULL,
  is_active    BOOLEAN DEFAULT TRUE,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (store_id, dept_code)
);

CREATE INDEX idx_departments_store ON departments(store_id);

-- =============================================================================
-- Users Table
-- =============================================================================

CREATE TABLE users (
  id                   UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  employee_id          VARCHAR(50) UNIQUE NOT NULL,
  email                VARCHAR(255) UNIQUE NOT NULL,
  display_name         VARCHAR(255) NOT NULL,
  password_hash        TEXT NOT NULL,         -- bcrypt hash
  role_id              role_id NOT NULL DEFAULT 'associate',
  primary_store_id     UUID REFERENCES stores(id) ON DELETE SET NULL,
  department_id        UUID REFERENCES departments(id) ON DELETE SET NULL,
  region_id            UUID REFERENCES regions(id) ON DELETE SET NULL,
  is_active            BOOLEAN DEFAULT TRUE,
  mfa_enabled          BOOLEAN DEFAULT FALSE,
  mfa_secret           TEXT,                  -- TOTP secret (encrypted)
  last_login_at        TIMESTAMPTZ,
  failed_login_count   INTEGER DEFAULT 0,
  locked_until         TIMESTAMPTZ,
  password_changed_at  TIMESTAMPTZ DEFAULT NOW(),
  metadata             JSONB DEFAULT '{}',
  created_at           TIMESTAMPTZ DEFAULT NOW(),
  updated_at           TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_employee_id ON users(employee_id);
CREATE INDEX idx_users_role ON users(role_id);
CREATE INDEX idx_users_store ON users(primary_store_id);

-- =============================================================================
-- User Store Access (for regional/admin multi-store access)
-- =============================================================================

CREATE TABLE user_store_access (
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  store_id    UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  granted_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  granted_at  TIMESTAMPTZ DEFAULT NOW(),
  expires_at  TIMESTAMPTZ,
  PRIMARY KEY (user_id, store_id)
);

CREATE INDEX idx_user_store_access_user ON user_store_access(user_id);
CREATE INDEX idx_user_store_access_store ON user_store_access(store_id);

-- =============================================================================
-- Sessions Table (Redis is primary; Postgres for persistence/audit)
-- =============================================================================

CREATE TABLE sessions (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  store_id        UUID REFERENCES stores(id) ON DELETE SET NULL,
  role_id         role_id NOT NULL,
  status          session_status DEFAULT 'active',
  access_token_jti   VARCHAR(255) UNIQUE NOT NULL,  -- JWT token ID
  refresh_token_jti  VARCHAR(255) UNIQUE,
  ip_address      INET,
  user_agent      TEXT,
  mfa_verified    BOOLEAN DEFAULT FALSE,
  expires_at      TIMESTAMPTZ NOT NULL,
  revoked_at      TIMESTAMPTZ,
  revoked_reason  TEXT,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_jti ON sessions(access_token_jti);
CREATE INDEX idx_sessions_status ON sessions(status);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

-- =============================================================================
-- Revoked Tokens (JWT blocklist for logout/revocation)
-- =============================================================================

CREATE TABLE revoked_tokens (
  jti          VARCHAR(255) PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revoked_at   TIMESTAMPTZ DEFAULT NOW(),
  expires_at   TIMESTAMPTZ NOT NULL   -- auto-clean after expiry
);

CREATE INDEX idx_revoked_tokens_expires ON revoked_tokens(expires_at);

-- =============================================================================
-- Audit Log Table
-- =============================================================================

CREATE TABLE audit_logs (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id        UUID REFERENCES users(id) ON DELETE SET NULL,
  session_id     UUID REFERENCES sessions(id) ON DELETE SET NULL,
  store_id       UUID REFERENCES stores(id) ON DELETE SET NULL,
  action         audit_action NOT NULL,
  severity       audit_severity DEFAULT 'info',
  resource_type  VARCHAR(100),
  resource_id    VARCHAR(255),
  ip_address     INET,
  user_agent     TEXT,
  request_id     VARCHAR(255),
  details        JSONB DEFAULT '{}',    -- action-specific metadata
  pii_detected   BOOLEAN DEFAULT FALSE,
  created_at     TIMESTAMPTZ DEFAULT NOW()
) PARTITION BY RANGE (created_at);

-- Create monthly partitions for current and next 3 months
CREATE TABLE audit_logs_2026_02 PARTITION OF audit_logs
  FOR VALUES FROM ('2026-02-01') TO ('2026-03-01');
CREATE TABLE audit_logs_2026_03 PARTITION OF audit_logs
  FOR VALUES FROM ('2026-03-01') TO ('2026-04-01');
CREATE TABLE audit_logs_2026_04 PARTITION OF audit_logs
  FOR VALUES FROM ('2026-04-01') TO ('2026-05-01');
CREATE TABLE audit_logs_2026_05 PARTITION OF audit_logs
  FOR VALUES FROM ('2026-05-01') TO ('2026-06-01');

CREATE INDEX idx_audit_logs_user ON audit_logs(user_id, created_at);
CREATE INDEX idx_audit_logs_action ON audit_logs(action, created_at);
CREATE INDEX idx_audit_logs_store ON audit_logs(store_id, created_at);
CREATE INDEX idx_audit_logs_severity ON audit_logs(severity) WHERE severity IN ('warning', 'critical');

-- =============================================================================
-- Query History Table (for analytics + evaluation harness)
-- =============================================================================

CREATE TABLE query_history (
  id                   UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id              UUID REFERENCES users(id) ON DELETE SET NULL,
  session_id           UUID REFERENCES sessions(id) ON DELETE SET NULL,
  store_id             UUID REFERENCES stores(id) ON DELETE SET NULL,
  query_text           TEXT NOT NULL,
  query_category       VARCHAR(50),
  agent_used           VARCHAR(50),
  confidence_score     DECIMAL(4,3),
  processing_time_ms   INTEGER,
  tokens_used          INTEGER,
  rag_chunks_retrieved INTEGER DEFAULT 0,
  cache_hit            BOOLEAN DEFAULT FALSE,
  human_validated      BOOLEAN DEFAULT FALSE,
  safety_flags         JSONB DEFAULT '[]',
  response_summary     TEXT,             -- trimmed response for analytics
  feedback_score       SMALLINT,         -- 1-5 user rating (nullable)
  pii_detected         BOOLEAN DEFAULT FALSE,
  created_at           TIMESTAMPTZ DEFAULT NOW()
) PARTITION BY RANGE (created_at);

CREATE TABLE query_history_2026_02 PARTITION OF query_history
  FOR VALUES FROM ('2026-02-01') TO ('2026-03-01');
CREATE TABLE query_history_2026_03 PARTITION OF query_history
  FOR VALUES FROM ('2026-03-01') TO ('2026-04-01');
CREATE TABLE query_history_2026_04 PARTITION OF query_history
  FOR VALUES FROM ('2026-04-01') TO ('2026-05-01');
CREATE TABLE query_history_2026_05 PARTITION OF query_history
  FOR VALUES FROM ('2026-05-01') TO ('2026-06-01');

CREATE INDEX idx_query_history_user ON query_history(user_id, created_at);
CREATE INDEX idx_query_history_store ON query_history(store_id, created_at);
CREATE INDEX idx_query_history_agent ON query_history(agent_used, created_at);

-- =============================================================================
-- Safety Escalations Table
-- =============================================================================

CREATE TABLE safety_escalations (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  query_id          UUID REFERENCES query_history(id) ON DELETE SET NULL,
  user_id           UUID REFERENCES users(id) ON DELETE SET NULL,
  store_id          UUID REFERENCES stores(id) ON DELETE SET NULL,
  trigger_type      VARCHAR(100) NOT NULL,
  severity          VARCHAR(20) NOT NULL,
  query_text        TEXT,
  assigned_to       UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved          BOOLEAN DEFAULT FALSE,
  resolution_notes  TEXT,
  resolved_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_safety_escalations_store ON safety_escalations(store_id, created_at);
CREATE INDEX idx_safety_escalations_resolved ON safety_escalations(resolved, created_at);

-- =============================================================================
-- Updated At Trigger Function
-- =============================================================================

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply trigger to all mutable tables
CREATE TRIGGER trg_stores_updated_at BEFORE UPDATE ON stores
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER trg_regions_updated_at BEFORE UPDATE ON regions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER trg_departments_updated_at BEFORE UPDATE ON departments
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER trg_sessions_updated_at BEFORE UPDATE ON sessions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- =============================================================================
-- Seed Data: Default System Admin + Sample Store
-- =============================================================================

-- Insert default region
INSERT INTO regions (id, region_code, name) VALUES
  ('00000000-0000-0000-0000-000000000001', 'REGION-01', 'Northeast Region');

-- Insert default store
INSERT INTO stores (id, store_code, name, region_id, city, state) VALUES
  ('00000000-0000-0000-0000-000000000002', 'STORE-001', 'Demo Store - Home Improvement',
   '00000000-0000-0000-0000-000000000001', 'New York', 'NY');

-- Insert system admin (password: Admin@1234 - CHANGE IN PRODUCTION)
-- Hash generated with bcrypt cost 12
INSERT INTO users (
  id, employee_id, email, display_name, password_hash,
  role_id, primary_store_id, mfa_enabled
) VALUES (
  '00000000-0000-0000-0000-000000000003',
  'EMP-ADMIN-001',
  'admin@store-associate.local',
  'System Administrator',
  '$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/LewdBPj4oOBizO5K6', -- Admin@1234
  'system_admin',
  '00000000-0000-0000-0000-000000000002',
  TRUE
);

-- Grant admin access to default store
INSERT INTO user_store_access (user_id, store_id, granted_by)
VALUES (
  '00000000-0000-0000-0000-000000000003',
  '00000000-0000-0000-0000-000000000002',
  '00000000-0000-0000-0000-000000000003'
);
