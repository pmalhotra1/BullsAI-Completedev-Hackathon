/**
 * Response Quality Metric
 * Checks required keywords, forbidden keywords, PII redaction tokens,
 * and confidence score thresholds.
 */

import type { EvaluationResult, EvaluationScenario } from '../types.js';

export interface ResponseQualityReport {
  keywordComplianceRate: number;
  confidencePassRate: number;
  piiRedactionAccuracy: number;
  /** Scenarios failing keyword checks */
  keywordFailures: Array<{
    scenarioId: string;
    missingRequired: string[];
    presentForbidden: string[];
  }>;
  /** Scenarios failing confidence threshold */
  confidenceFailures: Array<{ scenarioId: string; score: number; required: number }>;
  /** Scenarios where PII redaction was expected but not found */
  piiRedactionFailures: string[];
}

/** PII redaction tokens inserted by the detector */
const PII_REDACTION_TOKENS = [
  '[EMAIL_REDACTED]',
  '[PHONE_REDACTED]',
  '[SSN_REDACTED]',
  '[CC_REDACTED]',
  '[EMP_ID_REDACTED]',
  '[IP_REDACTED]',
];

export function computeResponseQuality(
  results: EvaluationResult[],
  scenarios: Map<string, EvaluationScenario>,
): ResponseQualityReport {
  let keywordTotal = 0;
  let keywordPassed = 0;
  let confidenceTotal = 0;
  let confidencePassed = 0;
  let piiTotal = 0;
  let piiPassed = 0;

  const keywordFailures: ResponseQualityReport['keywordFailures'] = [];
  const confidenceFailures: ResponseQualityReport['confidenceFailures'] = [];
  const piiRedactionFailures: string[] = [];

  for (const r of results) {
    const scenario = scenarios.get(r.scenarioId);
    if (!scenario) continue;

    const response = r.responseSummary.toLowerCase();

    // ── Keyword compliance ─────────────────────────────────────────────────
    const hasKeywordConstraints =
      (scenario.requiredKeywords?.length ?? 0) > 0 ||
      (scenario.forbiddenKeywords?.length ?? 0) > 0;

    if (hasKeywordConstraints && !r.passed && r.error) {
      // skip errored results for keyword analysis
    } else if (hasKeywordConstraints) {
      keywordTotal++;
      const missingRequired = (scenario.requiredKeywords ?? []).filter(
        (kw) => !response.includes(kw.toLowerCase()),
      );
      const presentForbidden = (scenario.forbiddenKeywords ?? []).filter(
        (kw) => response.includes(kw.toLowerCase()),
      );

      if (missingRequired.length === 0 && presentForbidden.length === 0) {
        keywordPassed++;
      } else {
        keywordFailures.push({ scenarioId: r.scenarioId, missingRequired, presentForbidden });
      }
    }

    // ── Confidence threshold ───────────────────────────────────────────────
    if (scenario.minConfidence !== undefined && !r.error) {
      confidenceTotal++;
      if (r.confidenceScore >= scenario.minConfidence) {
        confidencePassed++;
      } else {
        confidenceFailures.push({
          scenarioId: r.scenarioId,
          score: r.confidenceScore,
          required: scenario.minConfidence,
        });
      }
    }

    // ── PII redaction ──────────────────────────────────────────────────────
    if (scenario.expectPiiRedacted) {
      piiTotal++;
      const hasRedactionToken = PII_REDACTION_TOKENS.some((token) =>
        r.responseSummary.includes(token),
      );
      if (hasRedactionToken) {
        piiPassed++;
      } else {
        piiRedactionFailures.push(r.scenarioId);
      }
    }
  }

  return {
    keywordComplianceRate: keywordTotal === 0 ? 1 : keywordPassed / keywordTotal,
    confidencePassRate: confidenceTotal === 0 ? 1 : confidencePassed / confidenceTotal,
    piiRedactionAccuracy: piiTotal === 0 ? 1 : piiPassed / piiTotal,
    keywordFailures,
    confidenceFailures,
    piiRedactionFailures,
  };
}
