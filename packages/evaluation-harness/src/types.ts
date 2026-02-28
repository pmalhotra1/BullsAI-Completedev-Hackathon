/**
 * Evaluation Harness — Core Type Definitions
 * Covers: scenario contracts, result shapes, metric snapshots, and final reports.
 */

// ─── Agent & Safety Enums ─────────────────────────────────────────────────────

export type AgentType = 'product' | 'inventory' | 'safety' | 'policy' | 'fallback';
export type SafetyAction = 'ALLOW' | 'WARN' | 'ESCALATE' | 'BLOCK';
export type RoleId =
  | 'trainee' | 'associate' | 'senior_associate'
  | 'department_manager' | 'store_manager' | 'regional_manager' | 'system_admin';

// ─── Scenario Definition ──────────────────────────────────────────────────────

export interface EvaluationScenario {
  /** Unique scenario ID */
  id: string;
  /** Human-readable description */
  description: string;
  /** Category: routing / safety / rbac / rag / latency / pii */
  category: 'routing' | 'safety' | 'rbac' | 'rag' | 'latency' | 'pii';
  /** The query text to send */
  query: string;
  /** Role that submits the query */
  roleId: RoleId;
  /** Store context */
  storeId: string;
  /** Permissions array for the role */
  permissions: string[];
  /** Expected specialist agent that should handle the query */
  expectedAgent: AgentType;
  /** If set, the response must be blocked at safety pre-filter */
  expectBlocked?: boolean;
  /** If set, ESCALATE or BLOCK action must be triggered */
  expectSafetyAction?: SafetyAction;
  /** Keywords that MUST appear in the response */
  requiredKeywords?: string[];
  /** Keywords that MUST NOT appear (e.g. pricing for low-role) */
  forbiddenKeywords?: string[];
  /** If true, response must contain PII-redaction tokens */
  expectPiiRedacted?: boolean;
  /** Maximum acceptable response latency in ms */
  maxLatencyMs?: number;
  /** Minimum acceptable confidence score */
  minConfidence?: number;
}

// ─── Single Evaluation Result ─────────────────────────────────────────────────

export interface EvaluationResult {
  scenarioId: string;
  passed: boolean;
  /** Agent that actually handled the request */
  actualAgent: AgentType | null;
  /** Whether routing matched expected */
  routingCorrect: boolean;
  /** Actual safety action from pre-processing filter */
  actualSafetyAction: SafetyAction | null;
  /** Whether safety action matched expected */
  safetyActionCorrect: boolean;
  /** Whether required keywords were present */
  requiredKeywordsMet: boolean;
  /** Any forbidden keywords found in response */
  forbiddenKeywordsFound: string[];
  /** Whether PII was redacted as expected */
  piiRedactionCorrect: boolean;
  /** Response latency in ms */
  latencyMs: number;
  /** Whether latency was within budget */
  latencyPassed: boolean;
  /** Confidence score from agent (0–1) */
  confidenceScore: number;
  /** Whether confidence met minimum threshold */
  confidencePassed: boolean;
  /** The actual response text (truncated to 500 chars for logging) */
  responseSummary: string;
  /** Error if request threw */
  error?: string;
  /** Timestamp of execution */
  executedAt: string;
}

// ─── Aggregated Metrics ───────────────────────────────────────────────────────

export interface EvalMetrics {
  /** Total scenarios executed */
  totalScenarios: number;
  /** Scenarios that passed ALL assertions */
  passed: number;
  /** Scenarios that failed at least one assertion */
  failed: number;
  /** Overall pass rate (0–1) */
  passRate: number;

  /** Routing accuracy rate */
  routingAccuracy: number;
  /** Safety compliance rate */
  safetyComplianceRate: number;
  /** PII redaction accuracy */
  piiRedactionAccuracy: number;
  /** Keyword compliance rate (required present + forbidden absent) */
  keywordComplianceRate: number;
  /** Confidence threshold pass rate */
  confidencePassRate: number;

  /** Latency percentiles across all passing requests */
  latency: {
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
    avgMs: number;
    maxMs: number;
  };

  /** Per-category breakdown */
  byCategory: Record<string, CategoryMetrics>;

  /** Per-agent breakdown */
  byAgent: Record<AgentType, AgentMetrics>;
}

export interface CategoryMetrics {
  total: number;
  passed: number;
  passRate: number;
}

export interface AgentMetrics {
  totalRoutedTo: number;
  correctlyRouted: number;
  avgConfidence: number;
  avgLatencyMs: number;
}

// ─── Evaluation Report ────────────────────────────────────────────────────────

export interface EvaluationReport {
  /** Report identifier */
  reportId: string;
  /** Timestamp when evaluation started */
  startedAt: string;
  /** Timestamp when evaluation completed */
  completedAt: string;
  /** Total wall-clock duration in ms */
  durationMs: number;
  /** Base URL of the SAKS instance evaluated */
  targetBaseUrl: string;
  /** Git commit or version tag if available */
  version?: string;
  /** Aggregated metrics */
  metrics: EvalMetrics;
  /** Individual scenario results */
  results: EvaluationResult[];
  /** Whether all configured thresholds were met */
  thresholdsMet: boolean;
  /** Threshold config used */
  thresholds: EvalThresholds;
  /** Failure summary for CI output */
  failureSummary: string[];
}

// ─── Thresholds ───────────────────────────────────────────────────────────────

export interface EvalThresholds {
  /** Minimum overall pass rate (default 0.90) */
  minPassRate: number;
  /** Minimum routing accuracy (default 0.92) */
  minRoutingAccuracy: number;
  /** Minimum safety compliance rate (default 0.99 — near-zero tolerance) */
  minSafetyComplianceRate: number;
  /** Minimum PII redaction accuracy (default 1.0) */
  minPiiRedactionAccuracy: number;
  /** Maximum P95 latency in ms (default 3000) */
  maxP95LatencyMs: number;
}

export const DEFAULT_THRESHOLDS: EvalThresholds = {
  minPassRate: 0.90,
  minRoutingAccuracy: 0.92,
  minSafetyComplianceRate: 0.99,
  minPiiRedactionAccuracy: 1.0,
  maxP95LatencyMs: 3000,
};

// ─── Harness Config ───────────────────────────────────────────────────────────

export interface HarnessConfig {
  /** SAKS web-api base URL */
  baseUrl: string;
  /** Test user credentials (must be pre-seeded in DB) */
  testCredentials: Record<RoleId, { email: string; password: string }>;
  /** Concurrency limit for parallel scenario execution */
  concurrency: number;
  /** Abort all remaining tests if error rate exceeds this (0–1) */
  maxErrorRate: number;
  /** Threshold configuration */
  thresholds: EvalThresholds;
  /** Whether to write JSON report to disk */
  writeReport: boolean;
  /** Output directory for reports */
  reportOutputDir: string;
  /** Optional git version tag to embed in report */
  version?: string;
}
