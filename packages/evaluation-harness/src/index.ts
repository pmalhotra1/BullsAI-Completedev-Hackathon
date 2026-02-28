/**
 * @saks/evaluation-harness - Public API
 *
 * Exports everything needed to run evaluations programmatically
 * or to extend the harness with custom scenarios and metrics.
 */

// Core harness
export { EvaluationHarness } from './harness.js';

// Types
export type {
  EvaluationScenario,
  EvaluationResult,
  EvalMetrics,
  EvaluationReport,
  HarnessConfig,
  EvalThresholds,
  AgentType,
  SafetyAction,
  RoleId,
  CategoryMetrics,
  AgentMetrics,
} from './types.js';
export { DEFAULT_THRESHOLDS } from './types.js';

// Fixtures
export { GOLDEN_DATASET, getScenariosForCategory, getCriticalSafetyScenarios } from './fixtures/golden-dataset.js';

// Metrics (for custom evaluation pipelines)
export { computeRoutingAccuracy } from './metrics/routing-accuracy.js';
export { computeSafetyCompliance } from './metrics/safety-compliance.js';
export { computeResponseQuality } from './metrics/response-quality.js';
export { computeLatencyMetrics } from './metrics/latency.js';
