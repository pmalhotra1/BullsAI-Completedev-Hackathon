/**
 * Pre-Processing Safety Filter (Layer 1 - API Gateway)
 * First-line defense: query sanitization, injection prevention,
 * intent classification, and initial safety scoring.
 *
 * Layer execution order:
 *   1. Length check
 *   2. Injection detection (SQL, XSS, template, code-exec)
 *   3. HTML/whitespace sanitization
 *   4. PII detection & redaction  ← Layer 3
 *   5. Safety rules evaluation
 *
 * Target: <10ms processing time.
 */

import { safetyRulesEngine, type SafetyEvaluation } from '../rules/safety-rules-engine.js';
import { piiSafetyLayer } from '../pii/pii-filter.js';
import type { PIIType } from '@saks/shared-types';

// ─── Types ────────────────────────────────────────────────────────────────────

export type SafetyLevel = 'safe' | 'caution' | 'dangerous' | 'blocked';

export interface PreProcessingResult {
  sanitizedQuery: string;
  safetyLevel: SafetyLevel;
  safetyEvaluation: SafetyEvaluation;
  blocked: boolean;
  blockReason?: string;
  processingTimeMs: number;
  /** True when PII was detected and redacted from the incoming query */
  piiDetected: boolean;
  /** Distinct PII categories found — for audit logging/alerting */
  piiEntityTypes: PIIType[];
}

// ─── Blocked Patterns (Injection / Abuse Prevention) ─────────────────────────

const INJECTION_PATTERNS = [
  /(?:SELECT|INSERT|UPDATE|DELETE|DROP|UNION|--\s|;\s*$)/i, // SQL injection
  /<script[\s\S]*?>[\s\S]*?<\/script>/gi,                    // XSS scripts
  /\{\{[\s\S]*?\}\}/g,                                       // Template injection
  /\$\{[\s\S]*?\}/g,                                         // JS template literals
  /system\s*\(/i,                                            // Code execution
  /eval\s*\(/i,
  /exec\s*\(/i,
];

// Maximum allowed query length (characters)
const MAX_QUERY_LENGTH = 2000;

// ─── Pre-Processing Filter ────────────────────────────────────────────────────

export class PreProcessingFilter {
  /**
   * Main entry: sanitize and classify an incoming query.
   *
   * Returns a fully sanitized query (injection-free, HTML-stripped,
   * PII-redacted) and a complete safety assessment.
   */
  process(rawQuery: string, userId: string, roleId: string, storeId: string): PreProcessingResult {
    const start = Date.now();

    // ── 1. Length check ──────────────────────────────────────────────────────
    if (rawQuery.length > MAX_QUERY_LENGTH) {
      return this.buildBlockedResult(
        rawQuery.slice(0, MAX_QUERY_LENGTH),
        'Query exceeds maximum allowed length',
        Date.now() - start,
      );
    }

    // ── 2. Injection detection ───────────────────────────────────────────────
    let sanitized = rawQuery;
    for (const pattern of INJECTION_PATTERNS) {
      if (pattern.test(rawQuery)) {
        return this.buildBlockedResult(
          '',
          'Query contains potentially malicious content',
          Date.now() - start,
        );
      }
    }

    // ── 3. Basic sanitization (strip HTML tags, normalize whitespace) ────────
    sanitized = sanitized
      .replace(/<[^>]+>/g, '')  // Strip HTML
      .replace(/\s+/g, ' ')    // Normalize whitespace
      .trim();

    // ── 4. PII detection + redaction ─────────────────────────────────────────
    // Redact before the query reaches safety rules, LLM, or session memory.
    const piiResult = piiSafetyLayer.filterQuery(sanitized);
    sanitized = piiResult.redactedText;

    // ── 5. Safety rule evaluation ─────────────────────────────────────────────
    const safetyEvaluation = safetyRulesEngine.evaluate(sanitized, {
      userId,
      roleId,
      storeId,
    });

    let safetyLevel: SafetyLevel = 'safe';
    if (safetyEvaluation.overallAction === 'BLOCK') {
      safetyLevel = 'blocked';
    } else if (safetyEvaluation.overallAction === 'ESCALATE') {
      safetyLevel = 'dangerous';
    } else if (safetyEvaluation.overallAction === 'WARN') {
      safetyLevel = 'caution';
    }

    return {
      sanitizedQuery: sanitized,
      safetyLevel,
      safetyEvaluation,
      blocked: safetyLevel === 'blocked',
      blockReason: safetyEvaluation.blockReason,
      processingTimeMs: Date.now() - start,
      piiDetected: piiResult.piiDetected,
      piiEntityTypes: piiResult.entityTypes,
    };
  }

  private buildBlockedResult(
    sanitized: string,
    reason: string,
    processingTimeMs: number,
  ): PreProcessingResult {
    return {
      sanitizedQuery: sanitized,
      safetyLevel: 'blocked',
      safetyEvaluation: {
        overallAction: 'BLOCK',
        triggeredRules: [],
        requiresHumanValidation: false,
        safetyScore: 1.0,
        disclaimers: [],
        blockReason: reason,
      },
      blocked: true,
      blockReason: reason,
      processingTimeMs,
      piiDetected: false,
      piiEntityTypes: [],
    };
  }
}

// ─── Post-Processing Validator ────────────────────────────────────────────────

export interface PostProcessingResult {
  validatedResponse: string;
  safetyDisclaimersAdded: string[];
  contentModified: boolean;
  safetyScore: number;
  /** True when PII was detected and redacted from the LLM response */
  piiDetected: boolean;
  /** Distinct PII types scrubbed from the response */
  piiEntityTypes: PIIType[];
}

export class PostProcessingValidator {
  /**
   * Validate and enrich a generated response before delivery.
   *
   * Steps:
   *   1. Safety rule evaluation (query + proposed response)
   *   2. Prepend safety disclaimers
   *   3. PII scrub on final response  ← Layer 3 wired here
   *   4. Append general safety footer when safetyScore > 0.3
   */
  validate(
    response: string,
    originalQuery: string,
    userId: string,
    roleId: string,
    storeId: string,
  ): PostProcessingResult {
    const safetyEvaluation = safetyRulesEngine.evaluate(originalQuery, {
      userId,
      roleId,
      storeId,
      proposedResponse: response,
    });

    const disclaimers = safetyEvaluation.disclaimers;
    let validatedResponse = response;
    let contentModified = false;

    // ── Prepend safety disclaimers ────────────────────────────────────────────
    if (disclaimers.length > 0) {
      const disclaimerBlock = disclaimers.join('\n\n');
      validatedResponse = `${disclaimerBlock}\n\n---\n\n${validatedResponse}`;
      contentModified = true;
    }

    // ── General safety footer ─────────────────────────────────────────────────
    if (safetyEvaluation.safetyScore > 0.3) {
      validatedResponse +=
        '\n\n_For safety-critical questions, always verify with manufacturer documentation and consult your store manager._';
      contentModified = true;
    }

    // ── PII scrub on final response ───────────────────────────────────────────
    // Catches PII echoed verbatim from RAG context chunks or LLM hallucination.
    const piiResult = piiSafetyLayer.filterResponse(validatedResponse);
    if (piiResult.piiDetected) {
      validatedResponse = piiResult.redactedText;
      contentModified = true;
    }

    return {
      validatedResponse,
      safetyDisclaimersAdded: disclaimers,
      contentModified,
      safetyScore: safetyEvaluation.safetyScore,
      piiDetected: piiResult.piiDetected,
      piiEntityTypes: piiResult.entityTypes,
    };
  }
}

// Singletons
export const preProcessingFilter = new PreProcessingFilter();
export const postProcessingValidator = new PostProcessingValidator();
