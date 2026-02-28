/**
 * PII Detector (Layer 2 & 3 - Agent + Memory Layer)
 * Detects and redacts PII from text before storage in memory
 * or agent processing. Operates at <50ms for p95.
 */

import type { PIIDetectionResult, PIIEntity, PIIType } from '@saks/shared-types';

// ─── PII Regex Patterns ───────────────────────────────────────────────────────

const PII_PATTERNS: Array<{ type: PIIType; pattern: RegExp; redact: string }> = [
  {
    type: 'EMAIL',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g,
    redact: '[EMAIL_REDACTED]',
  },
  {
    type: 'PHONE',
    pattern: /\b(\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g,
    redact: '[PHONE_REDACTED]',
  },
  {
    type: 'SSN',
    pattern: /\b\d{3}-\d{2}-\d{4}\b/g,
    redact: '[SSN_REDACTED]',
  },
  {
    type: 'CREDIT_CARD',
    pattern: /\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13}|3(?:0[0-5]|[68][0-9])[0-9]{11})\b/g,
    redact: '[CC_REDACTED]',
  },
  {
    type: 'EMPLOYEE_ID',
    // EMP-XXXXX or EMP-XXXXXXX format
    pattern: /\bEMP-[A-Z0-9-]{4,12}\b/g,
    redact: '[EMP_ID_REDACTED]',
  },
  {
    type: 'IP_ADDRESS',
    pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
    redact: '[IP_REDACTED]',
  },
];

// ─── PII Detector ─────────────────────────────────────────────────────────────

export class PIIDetector {
  /**
   * Detect PII entities in text.
   * Returns detection result with entities and optionally redacted text.
   */
  detect(text: string, redact = true): PIIDetectionResult {
    const startTime = Date.now();
    const entities: PIIEntity[] = [];
    let redactedText = text;

    for (const { type, pattern, redact: redactWith } of PII_PATTERNS) {
      // Reset regex lastIndex for global patterns
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;

      while ((match = pattern.exec(text)) !== null) {
        entities.push({
          type,
          value: match[0],
          startIndex: match.index,
          endIndex: match.index + match[0].length,
          confidence: 0.95, // Rule-based detectors have high confidence
        });
      }

      if (redact && entities.some((e) => e.type === type)) {
        pattern.lastIndex = 0;
        redactedText = redactedText.replace(pattern, redactWith);
      }
    }

    return {
      detected: entities.length > 0,
      entities,
      redactedText: redact ? redactedText : undefined,
      detectionTimeMs: Date.now() - startTime,
    };
  }

  /**
   * Quick check: does text contain any PII? (no entity extraction)
   */
  hasPII(text: string): boolean {
    for (const { pattern } of PII_PATTERNS) {
      pattern.lastIndex = 0;
      if (pattern.test(text)) return true;
    }
    return false;
  }

  /**
   * Redact PII from text and return sanitized version.
   */
  redact(text: string): string {
    const result = this.detect(text, true);
    return result.redactedText ?? text;
  }
}

// Singleton export
export const piiDetector = new PIIDetector();
