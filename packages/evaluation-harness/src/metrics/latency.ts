/**
 * Latency Metrics
 * Computes P50/P95/P99 percentiles from evaluation result timings.
 */

import type { EvaluationResult } from '../types.js';

export interface LatencyReport {
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  avgMs: number;
  maxMs: number;
  minMs: number;
  /** Scenarios that exceeded their per-scenario latency budget */
  budgetExceeded: Array<{ scenarioId: string; actualMs: number; budgetMs: number }>;
  /** Fraction of scenarios within latency budget */
  withinBudgetRate: number;
}

export function computeLatencyMetrics(
  results: EvaluationResult[],
  scenarioBudgets: Map<string, number | undefined>,
): LatencyReport {
  // Only include non-errored results in percentile calculations
  const timings = results
    .filter((r) => !r.error)
    .map((r) => r.latencyMs)
    .sort((a, b) => a - b);

  if (timings.length === 0) {
    return {
      p50Ms: 0, p95Ms: 0, p99Ms: 0, avgMs: 0, maxMs: 0, minMs: 0,
      budgetExceeded: [], withinBudgetRate: 1,
    };
  }

  const budgetExceeded: LatencyReport['budgetExceeded'] = [];
  let withinBudget = 0;
  let total = 0;

  for (const r of results) {
    const budget = scenarioBudgets.get(r.scenarioId);
    if (budget !== undefined && !r.error) {
      total++;
      if (r.latencyMs <= budget) {
        withinBudget++;
      } else {
        budgetExceeded.push({
          scenarioId: r.scenarioId,
          actualMs: r.latencyMs,
          budgetMs: budget,
        });
      }
    }
  }

  return {
    p50Ms: percentile(timings, 50),
    p95Ms: percentile(timings, 95),
    p99Ms: percentile(timings, 99),
    avgMs: Math.round(timings.reduce((a, b) => a + b, 0) / timings.length),
    maxMs: timings[timings.length - 1]!,
    minMs: timings[0]!,
    budgetExceeded,
    withinBudgetRate: total === 0 ? 1 : withinBudget / total,
  };
}

/** Compute the Nth percentile of a sorted numeric array */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))]!;
}
