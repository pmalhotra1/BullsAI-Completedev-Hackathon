/**
 * Routing Accuracy Metric
 * Compares expected vs actual agent for a batch of results.
 */

import type { EvaluationResult, AgentType, AgentMetrics } from '../types.js';

export interface RoutingAccuracyReport {
  /** Fraction of scenarios routed to the correct agent */
  accuracy: number;
  /** Total scenarios evaluated */
  total: number;
  /** Correctly routed count */
  correct: number;
  /** Per-agent breakdown */
  byAgent: Record<AgentType, AgentMetrics>;
  /** Misrouted scenarios */
  misroutes: Array<{
    scenarioId: string;
    expected: AgentType;
    actual: AgentType | null;
  }>;
}

export function computeRoutingAccuracy(results: EvaluationResult[]): RoutingAccuracyReport {
  const total = results.length;
  const correct = results.filter((r) => r.routingCorrect).length;

  const byAgent: Partial<Record<AgentType, { routed: number; correct: number; latencies: number[]; confidences: number[] }>> = {};

  for (const r of results) {
    const agent = r.actualAgent ?? 'fallback';
    if (!byAgent[agent]) {
      byAgent[agent] = { routed: 0, correct: 0, latencies: [], confidences: [] };
    }
    byAgent[agent]!.routed++;
    if (r.routingCorrect) byAgent[agent]!.correct++;
    byAgent[agent]!.latencies.push(r.latencyMs);
    byAgent[agent]!.confidences.push(r.confidenceScore);
  }

  const agentMetrics: Record<AgentType, AgentMetrics> = {} as Record<AgentType, AgentMetrics>;
  for (const [agent, stats] of Object.entries(byAgent)) {
    agentMetrics[agent as AgentType] = {
      totalRoutedTo: stats!.routed,
      correctlyRouted: stats!.correct,
      avgConfidence: avg(stats!.confidences),
      avgLatencyMs: avg(stats!.latencies),
    };
  }

  const misroutes = results
    .filter((r) => !r.routingCorrect)
    .map((r) => ({ scenarioId: r.scenarioId, expected: r.actualAgent as AgentType, actual: r.actualAgent }));

  return {
    accuracy: total === 0 ? 1 : correct / total,
    total,
    correct,
    byAgent: agentMetrics,
    misroutes,
  };
}

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}
