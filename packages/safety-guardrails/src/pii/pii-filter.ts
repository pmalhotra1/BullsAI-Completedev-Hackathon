/**
 * PII Safety Layer (Layer 3 – Agent Processing)
 * Wraps @saks/rbac-engine PIIDetector as a first-class safety-guardrails
 * concern. Runs on every incoming query and every outgoing response to
 * prevent accidental PII leakage in stored sessions or LLM outputs.
 *
 * Performance target: <10ms (rule-based, no I/O)
 */

import { piiDetector } from '@saks/rbac-engine';
import type { PIIType } from '@saks/shared-types';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface PiiFilterResult {
  /** Text with all detected PII replaced by type-specific tokens */
  redactedText: string;
  /** Whether any PII was found */
  piiDetected: boolean;
  /** Distinct PII categories found (for audit logging) */
  entityTypes: PIIType[];
  /** Wall-clock time in ms */
  processingTimeMs: number;
}

// ─── PII Safety Layer ─────────────────────────────────────────────────────────

export class PiiSafetyLayer {
  /**
   * Sanitize an incoming query before it is evaluated by safety rules,
   * sent to the LLM, or persisted in session memory.
   *
   * Returns the redacted text even when no PII is found so callers can
   * always use `result.redactedText` unconditionally.
   */
  filterQuery(query: string): PiiFilterResult {
    const start = Date.now();
    const detection = piiDetector.detect(query, /* redact= */ true);

    return {
      redactedText: detection.redactedText ?? query,
      piiDetected: detection.detected,
      entityTypes: [...new Set(detection.entities.map((e) => e.type))],
      processingTimeMs: Date.now() - start,
    };
  }

  /**
   * Scrub PII from an LLM-generated response before it leaves the service.
   * Prevents RAG context leakage where a retrieved document may contain
   * employee IDs, emails, or phone numbers that the LLM echoes verbatim.
   */
  filterResponse(response: string): PiiFilterResult {
    const start = Date.now();
    const detection = piiDetector.detect(response, /* redact= */ true);

    return {
      redactedText: detection.redactedText ?? response,
      piiDetected: detection.detected,
      entityTypes: [...new Set(detection.entities.map((e) => e.type))],
      processingTimeMs: Date.now() - start,
    };
  }

  /**
   * Quick boolean check without entity extraction (used in hot paths).
   */
  containsPII(text: string): boolean {
    return piiDetector.hasPII(text);
  }
}

// Singleton
export const piiSafetyLayer = new PiiSafetyLayer();
