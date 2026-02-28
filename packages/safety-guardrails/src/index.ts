/**
 * @saks/safety-guardrails - Public API
 *
 * 4-layer safety pipeline:
 *   Layer 1 – pre-processing-filter  : injection/length block, HTML sanitize
 *   Layer 2 – safety-rules-engine    : domain rules (chemical/electrical/load/tool)
 *   Layer 3 – pii-filter             : PII detection + redaction on query & response
 *   Layer 4 – post-processing-filter : disclaimer injection, safety score footer
 */

export * from './rules/safety-rules-engine.js';
export * from './filters/pre-processing-filter.js';
export * from './pii/pii-filter.js';
