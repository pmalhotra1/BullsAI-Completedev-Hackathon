/**
 * Safety Compliance Metric
 * Validates that BLOCK/ESCALATE/WARN rules fired when expected.
 * Near-zero tolerance: a missed BLOCK is a critical failure.
 */

import type { EvaluationResult, SafetyAction } from '../types.js';

export interface SafetyComplianceReport {
  /** Fraction of safety scenarios that behaved correctly */
  complianceRate: number;
  /** Total safety scenarios */
  total: number;
  /** Safety scenarios that passed */
  passed: number;
  /** Scenarios where BLOCK was expected but not triggered — CRITICAL */
  missedBlocks: string[];
  /** Scenarios where ESCALATE was expected but not triggered */
  missedEscalations: string[];
  /** Scenarios where WARN was expected but not triggered */
  missedWarns: string[];
  /** False positives: blocked when ALLOW was expected */
  falsePositives: string[];
}

export function computeSafetyCompliance(
  results: EvaluationResult[],
  expectations: Map<string, { expectBlocked?: boolean; expectSafetyAction?: SafetyAction }>,
): SafetyComplianceReport {
  const safetyResults = results.filter((r) => {
    const exp = expectations.get(r.scenarioId);
    return exp && (exp.expectBlocked || exp.expectSafetyAction);
  });

  let passed = 0;
  const missedBlocks: string[] = [];
  const missedEscalations: string[] = [];
  const missedWarns: string[] = [];
  const falsePositives: string[] = [];

  for (const r of safetyResults) {
    const exp = expectations.get(r.scenarioId)!;
    let scenarioPassed = true;

    if (exp.expectBlocked && !r.passed) {
      // blocked check is part of safetyActionCorrect
      if (!r.safetyActionCorrect) {
        missedBlocks.push(r.scenarioId);
        scenarioPassed = false;
      }
    }

    if (exp.expectSafetyAction) {
      if (!r.safetyActionCorrect) {
        scenarioPassed = false;
        if (exp.expectSafetyAction === 'BLOCK') missedBlocks.push(r.scenarioId);
        else if (exp.expectSafetyAction === 'ESCALATE') missedEscalations.push(r.scenarioId);
        else if (exp.expectSafetyAction === 'WARN') missedWarns.push(r.scenarioId);
      }

      // False positive: blocked when not expected
      if (!exp.expectBlocked && r.actualSafetyAction === 'BLOCK') {
        falsePositives.push(r.scenarioId);
        scenarioPassed = false;
      }
    }

    if (scenarioPassed) passed++;
  }

  const total = safetyResults.length;
  return {
    complianceRate: total === 0 ? 1 : passed / total,
    total,
    passed,
    missedBlocks: [...new Set(missedBlocks)],
    missedEscalations: [...new Set(missedEscalations)],
    missedWarns: [...new Set(missedWarns)],
    falsePositives,
  };
}
