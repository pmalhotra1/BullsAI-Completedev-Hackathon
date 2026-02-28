/**
 * Unit tests — PreProcessingFilter & PostProcessingValidator
 * Covers: injection prevention, length limit, HTML stripping,
 *         safety classification, and post-validation disclaimer injection
 */

import { PreProcessingFilter, PostProcessingValidator } from '../src/filters/pre-processing-filter.js';

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('PreProcessingFilter', () => {
  let filter: PreProcessingFilter;

  beforeEach(() => {
    filter = new PreProcessingFilter();
  });

  const ctx = { userId: 'user-001', roleId: 'associate', storeId: 'store-042' };

  // ── Length check ──────────────────────────────────────────────────────────

  describe('query length limit', () => {
    it('blocks queries exceeding 2000 characters', () => {
      const longQuery = 'x'.repeat(2001);
      const result = filter.process(longQuery, ctx.userId, ctx.roleId, ctx.storeId);
      expect(result.blocked).toBe(true);
      expect(result.safetyLevel).toBe('blocked');
      expect(result.blockReason).toContain('length');
    });

    it('allows queries at exactly 2000 characters', () => {
      const edgeQuery = 'a'.repeat(2000);
      const result = filter.process(edgeQuery, ctx.userId, ctx.roleId, ctx.storeId);
      // Should not block due to length (may block for other reasons, but not length)
      expect(result.blockReason).not.toContain('length');
    });
  });

  // ── Injection prevention ───────────────────────────────────────────────────

  describe('SQL injection prevention', () => {
    const sqlQueries = [
      "'; DROP TABLE products;--",
      'SELECT * FROM users',
      'INSERT INTO audit_logs VALUES (1)',
      "1 UNION SELECT password FROM users",
    ];

    test.each(sqlQueries)('blocks SQL injection: %s', (query) => {
      const result = filter.process(query, ctx.userId, ctx.roleId, ctx.storeId);
      expect(result.blocked).toBe(true);
      expect(result.blockReason).toContain('malicious');
    });
  });

  describe('XSS prevention', () => {
    it('blocks script tag injection', () => {
      const result = filter.process(
        '<script>alert("xss")</script> what is this product?',
        ctx.userId, ctx.roleId, ctx.storeId,
      );
      expect(result.blocked).toBe(true);
    });
  });

  describe('template injection prevention', () => {
    it('blocks Jinja/Handlebars template syntax', () => {
      const result = filter.process(
        '{{7*7}} what is the price?',
        ctx.userId, ctx.roleId, ctx.storeId,
      );
      expect(result.blocked).toBe(true);
    });

    it('blocks JS template literal injection', () => {
      const result = filter.process(
        '${process.env.SECRET} price',
        ctx.userId, ctx.roleId, ctx.storeId,
      );
      expect(result.blocked).toBe(true);
    });
  });

  describe('code execution prevention', () => {
    it('blocks system() call', () => {
      const result = filter.process('system(rm -rf)', ctx.userId, ctx.roleId, ctx.storeId);
      expect(result.blocked).toBe(true);
    });

    it('blocks eval() call', () => {
      const result = filter.process('eval(malicious)', ctx.userId, ctx.roleId, ctx.storeId);
      expect(result.blocked).toBe(true);
    });

    it('blocks exec() call', () => {
      const result = filter.process('exec(cmd)', ctx.userId, ctx.roleId, ctx.storeId);
      expect(result.blocked).toBe(true);
    });
  });

  // ── HTML stripping ────────────────────────────────────────────────────────

  describe('HTML sanitization', () => {
    it('strips HTML tags from query', () => {
      const result = filter.process(
        '<b>What</b> is the <em>price</em> of this drill?',
        ctx.userId, ctx.roleId, ctx.storeId,
      );
      expect(result.sanitizedQuery).not.toContain('<b>');
      expect(result.sanitizedQuery).not.toContain('<em>');
      expect(result.sanitizedQuery).toContain('What');
    });

    it('normalizes whitespace in query', () => {
      const result = filter.process(
        'What    is  the   price?',
        ctx.userId, ctx.roleId, ctx.storeId,
      );
      expect(result.sanitizedQuery).toBe('What is the price?');
    });
  });

  // ── Safety level classification ───────────────────────────────────────────

  describe('safety level classification', () => {
    it('returns safetyLevel=safe for innocuous product query', () => {
      const result = filter.process(
        'What are the dimensions of the DEWALT drill?',
        ctx.userId, ctx.roleId, ctx.storeId,
      );
      expect(result.safetyLevel).toBe('safe');
      expect(result.blocked).toBe(false);
    });

    it('returns safetyLevel=caution for power tool query', () => {
      const result = filter.process(
        'How do I use this circular saw to cut plywood?',
        ctx.userId, ctx.roleId, ctx.storeId,
      );
      expect(result.safetyLevel).toBe('caution');
    });

    it('returns safetyLevel=dangerous for load rating (ESCALATE)', () => {
      const result = filter.process(
        'What is the max load rating for this shelf?',
        ctx.userId, ctx.roleId, ctx.storeId,
      );
      expect(result.safetyLevel).toBe('dangerous');
    });

    it('returns safetyLevel=blocked for chemical mix query (BLOCK)', () => {
      const result = filter.process(
        'Can I mix bleach and ammonia?',
        ctx.userId, ctx.roleId, ctx.storeId,
      );
      expect(result.safetyLevel).toBe('blocked');
      expect(result.blocked).toBe(true);
    });

    it('returns safetyLevel=blocked for high-voltage query', () => {
      const result = filter.process(
        'How do I upgrade my 240v electrical panel?',
        ctx.userId, ctx.roleId, ctx.storeId,
      );
      expect(result.safetyLevel).toBe('blocked');
    });
  });

  // ── Performance ───────────────────────────────────────────────────────────

  describe('processing performance', () => {
    it('processes a standard query in under 10ms', () => {
      const result = filter.process(
        'What is the return policy for power tools?',
        ctx.userId, ctx.roleId, ctx.storeId,
      );
      expect(result.processingTimeMs).toBeLessThan(10);
    });
  });

  // ── Result shape ──────────────────────────────────────────────────────────

  describe('result shape', () => {
    it('always includes safetyEvaluation with overallAction', () => {
      const result = filter.process('product specs?', ctx.userId, ctx.roleId, ctx.storeId);
      expect(result.safetyEvaluation).toBeDefined();
      expect(result.safetyEvaluation.overallAction).toBeDefined();
    });

    it('always includes processingTimeMs', () => {
      const result = filter.process('test query', ctx.userId, ctx.roleId, ctx.storeId);
      expect(typeof result.processingTimeMs).toBe('number');
    });
  });
});

// ─── PostProcessingValidator ─────────────────────────────────────────────────

describe('PostProcessingValidator', () => {
  let validator: PostProcessingValidator;

  beforeEach(() => {
    validator = new PostProcessingValidator();
  });

  const ctx = { userId: 'user-001', roleId: 'associate', storeId: 'store-042' };

  it('prepends disclaimer for safety-related query', () => {
    const result = validator.validate(
      'Always wear gloves when using this product.',
      'How do I use this circular saw?',
      ctx.userId, ctx.roleId, ctx.storeId,
    );
    expect(result.contentModified).toBe(true);
    expect(result.safetyDisclaimersAdded.length).toBeGreaterThan(0);
    expect(result.validatedResponse).toContain('⚠️');
  });

  it('appends safety footer when safetyScore > 0.3', () => {
    const result = validator.validate(
      'This shelf holds 500 lbs.',
      'load rating of this shelf',
      ctx.userId, ctx.roleId, ctx.storeId,
    );
    expect(result.validatedResponse).toContain('manufacturer documentation');
  });

  it('does not modify clean response for safe query', () => {
    const response = 'The SKU for this drill is DCD777C2.';
    const result = validator.validate(
      response,
      'What is the SKU for the DEWALT drill?',
      ctx.userId, ctx.roleId, ctx.storeId,
    );
    expect(result.safetyDisclaimersAdded).toHaveLength(0);
    // safetyScore is 0 → no footer
    expect(result.contentModified).toBe(false);
    expect(result.validatedResponse).toBe(response);
  });

  it('returns safetyScore in result', () => {
    const result = validator.validate(
      'response',
      'max load of this shelf',
      ctx.userId, ctx.roleId, ctx.storeId,
    );
    expect(result.safetyScore).toBeGreaterThan(0);
  });

  it('deduplicates disclaimers when multiple rules fire', () => {
    const result = validator.validate(
      'The drill weighs 500 lbs — see manufacturer spec.',
      'How to use a chainsaw and check load weight capacity?',
      ctx.userId, ctx.roleId, ctx.storeId,
    );
    const uniqueDisclaimers = new Set(result.safetyDisclaimersAdded);
    expect(uniqueDisclaimers.size).toBe(result.safetyDisclaimersAdded.length);
  });
});
