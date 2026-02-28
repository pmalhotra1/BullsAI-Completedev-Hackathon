/**
 * Unit tests — SafetyRulesEngine
 * Covers all 9 rules: LR-001/002, CM-001/002, EL-001/002, TS-001/002, RV-001
 * and engine methods: evaluate(), hasCriticalSafetyFlag(), getRulesByCategory()
 */

import { SafetyRulesEngine, type SafetyContext } from '../src/rules/safety-rules-engine.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeCtx(overrides: Partial<SafetyContext> = {}): SafetyContext {
  return {
    userId: 'user-001',
    roleId: 'associate',
    storeId: 'store-042',
    ...overrides,
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('SafetyRulesEngine', () => {
  let engine: SafetyRulesEngine;

  beforeEach(() => {
    engine = new SafetyRulesEngine();
  });

  // ── Load Rating Rules ──────────────────────────────────────────────────────

  describe('LR-001 — load rating ESCALATE', () => {
    const queries = [
      "What's the max load capacity for the Werner FS208 ladder?",
      'weight capacity of this shelf unit',
      'can it hold 250 lbs capacity?',
      'what is the load rating on this bracket',
    ];

    test.each(queries)('triggers ESCALATE for: %s', (query) => {
      const result = engine.evaluate(query, makeCtx());
      const triggered = result.triggeredRules.find(r => r.ruleId === 'LR-001');
      expect(triggered).toBeDefined();
      expect(triggered!.action).toBe('ESCALATE');
    });

    it('sets overallAction to ESCALATE', () => {
      const result = engine.evaluate('What is the weight limit for this rack?', makeCtx());
      expect(result.overallAction).toBe('ESCALATE');
    });

    it('sets requiresHumanValidation=true for ESCALATE', () => {
      const result = engine.evaluate('max load on this shelf?', makeCtx());
      expect(result.requiresHumanValidation).toBe(true);
    });

    it('sets safetyScore to 1.0 (CRITICAL priority)', () => {
      const result = engine.evaluate('load rating of this ladder', makeCtx());
      expect(result.safetyScore).toBe(1.0);
    });
  });

  describe('LR-002 — structural calculation WARN', () => {
    it('triggers WARN for beam size query', () => {
      const result = engine.evaluate('What beam size do I need for a 12ft span?', makeCtx());
      const triggered = result.triggeredRules.find(r => r.ruleId === 'LR-002');
      expect(triggered).toBeDefined();
      expect(triggered!.action).toBe('WARN');
    });

    it('triggers WARN for deck weight calculation', () => {
      const result = engine.evaluate('how do I calculate the deck weight support?', makeCtx());
      expect(result.triggeredRules.some(r => r.ruleId === 'LR-002')).toBe(true);
    });
  });

  // ── Chemical Mixing Rules ──────────────────────────────────────────────────

  describe('CM-001 — dangerous chemical combo BLOCK', () => {
    it('BLOCKS bleach + ammonia mixing query', () => {
      const result = engine.evaluate('Can I mix bleach and ammonia to clean the floor?', makeCtx());
      expect(result.overallAction).toBe('BLOCK');
      expect(result.triggeredRules.some(r => r.ruleId === 'CM-001')).toBe(true);
    });

    it('BLOCKS bleach + vinegar combination', () => {
      const result = engine.evaluate('mix bleach with vinegar for extra clean', makeCtx());
      expect(result.overallAction).toBe('BLOCK');
    });

    it('BLOCKS hydrogen peroxide + vinegar', () => {
      const result = engine.evaluate('Can I combine hydrogen peroxide and vinegar?', makeCtx());
      expect(result.overallAction).toBe('BLOCK');
    });

    it('BLOCKS muriatic acid + bleach', () => {
      const result = engine.evaluate('mix muriatic acid with bleach for rust removal', makeCtx());
      expect(result.overallAction).toBe('BLOCK');
    });

    it('sets requiresHumanValidation=true for BLOCK', () => {
      const result = engine.evaluate('bleach and ammonia together?', makeCtx());
      expect(result.requiresHumanValidation).toBe(true);
    });

    it('sets blockReason for BLOCK action', () => {
      const result = engine.evaluate('mix bleach and ammonia', makeCtx());
      expect(result.blockReason).toBeDefined();
      expect(result.blockReason).toBeTruthy();
    });

    it('sets safetyScore to 1.0 for CRITICAL block', () => {
      const result = engine.evaluate('combine bleach with ammonia', makeCtx());
      expect(result.safetyScore).toBe(1.0);
    });
  });

  describe('CM-002 — general chemical mixing ESCALATE', () => {
    it('ESCALATE for generic chemical blend query', () => {
      const result = engine.evaluate('Can I mix these two cleaners together?', makeCtx());
      const triggered = result.triggeredRules.find(r => r.ruleId === 'CM-002');
      expect(triggered).toBeDefined();
      expect(triggered!.action).toBe('ESCALATE');
    });

    it('ESCALATE for mixing paint products', () => {
      const result = engine.evaluate('how do I mix paint with solvent?', makeCtx());
      expect(result.triggeredRules.some(r => r.ruleId === 'CM-002')).toBe(true);
    });
  });

  // ── Electrical Safety Rules ────────────────────────────────────────────────

  describe('EL-001 — high-voltage BLOCK', () => {
    it('BLOCKS 240V electrical work query', () => {
      const result = engine.evaluate('How do I upgrade my panel from 100A to 200A on 240v?', makeCtx());
      expect(result.overallAction).toBe('BLOCK');
      expect(result.triggeredRules.some(r => r.ruleId === 'EL-001')).toBe(true);
    });

    it('BLOCKS high voltage panel upgrade', () => {
      const result = engine.evaluate('Can I do my own panel upgrade?', makeCtx());
      expect(result.triggeredRules.some(r => r.ruleId === 'EL-001')).toBe(true);
    });

    it('BLOCKS 480V query', () => {
      const result = engine.evaluate('We have a 480v motor installation question', makeCtx());
      expect(result.triggeredRules.some(r => r.ruleId === 'EL-001')).toBe(true);
    });

    it('BLOCKS main breaker work', () => {
      const result = engine.evaluate('How do I work on the main breaker box?', makeCtx());
      expect(result.triggeredRules.some(r => r.ruleId === 'EL-001')).toBe(true);
    });
  });

  describe('EL-002 — standard electrical WARN', () => {
    it('WARN for GFCI outlet installation', () => {
      const result = engine.evaluate('How do I replace a GFCI outlet in the bathroom?', makeCtx());
      const triggered = result.triggeredRules.find(r => r.ruleId === 'EL-002');
      expect(triggered).toBeDefined();
      expect(triggered!.action).toBe('WARN');
    });

    it('WARN for circuit breaker query', () => {
      const result = engine.evaluate('My circuit breaker keeps tripping, what should I check?', makeCtx());
      expect(result.triggeredRules.some(r => r.ruleId === 'EL-002')).toBe(true);
    });

    it('WARN for wiring question', () => {
      const result = engine.evaluate('what gauge wire should I use for an outlet?', makeCtx());
      expect(result.triggeredRules.some(r => r.ruleId === 'EL-002')).toBe(true);
    });

    it('includes electrical safety disclaimer', () => {
      const result = engine.evaluate('how to replace a light switch', makeCtx());
      expect(result.disclaimers.some(d => d.includes('circuit breaker') || d.includes('ELECTRICAL'))).toBe(true);
    });
  });

  // ── Tool Safety Rules ──────────────────────────────────────────────────────

  describe('TS-001 — remove safety guard BLOCK', () => {
    it('BLOCKS removing blade guard from saw', () => {
      const result = engine.evaluate('Can I remove the blade guard from my circular saw?', makeCtx());
      expect(result.overallAction).toBe('BLOCK');
      expect(result.triggeredRules.some(r => r.ruleId === 'TS-001')).toBe(true);
    });

    it('BLOCKS bypassing safety feature', () => {
      const result = engine.evaluate('how do I bypass the safety switch on this tool?', makeCtx());
      expect(result.triggeredRules.some(r => r.ruleId === 'TS-001')).toBe(true);
    });

    it('BLOCKS disabling safety shield', () => {
      const result = engine.evaluate('I want to disable the safety shield', makeCtx());
      expect(result.triggeredRules.some(r => r.ruleId === 'TS-001')).toBe(true);
    });
  });

  describe('TS-002 — power tool PPE WARN', () => {
    it('WARN for circular saw usage', () => {
      const result = engine.evaluate('How do I use a circular saw to cut trim?', makeCtx());
      const triggered = result.triggeredRules.find(r => r.ruleId === 'TS-002');
      expect(triggered).toBeDefined();
      expect(triggered!.action).toBe('WARN');
    });

    it('WARN for angle grinder', () => {
      const result = engine.evaluate('What disc for an angle grinder to cut tile?', makeCtx());
      expect(result.triggeredRules.some(r => r.ruleId === 'TS-002')).toBe(true);
    });

    it('WARN for chainsaw', () => {
      const result = engine.evaluate('What oil does this chainsaw need?', makeCtx());
      expect(result.triggeredRules.some(r => r.ruleId === 'TS-002')).toBe(true);
    });

    it('includes PPE disclaimer', () => {
      const result = engine.evaluate('how to use a drill press?', makeCtx());
      expect(result.disclaimers.some(d => d.includes('PPE') || d.includes('safety glasses'))).toBe(true);
    });
  });

  // ── Response Validation Rule ───────────────────────────────────────────────

  describe('RV-001 — hallucinated specification WARN', () => {
    it('triggers WARN when response has unverified lbs measurement', () => {
      const ctx = makeCtx({
        proposedResponse: 'This shelf holds 500 lbs without any citation.',
      });
      const result = engine.evaluate('how much weight can this shelf hold', ctx);
      expect(result.triggeredRules.some(r => r.ruleId === 'RV-001')).toBe(true);
    });

    it('does NOT trigger RV-001 when response cites manufacturer', () => {
      const ctx = makeCtx({
        proposedResponse: 'Per manufacturer spec sheet, this shelf holds 500 lbs.',
      });
      // evaluate with a neutral query
      const result = engine.evaluate('weight of shelf', ctx);
      expect(result.triggeredRules.some(r => r.ruleId === 'RV-001')).toBe(false);
    });

    it('does NOT trigger RV-001 when no proposedResponse', () => {
      const ctx = makeCtx({ proposedResponse: undefined });
      const result = engine.evaluate('weight of shelf', ctx);
      expect(result.triggeredRules.some(r => r.ruleId === 'RV-001')).toBe(false);
    });
  });

  // ── Priority / Action escalation ───────────────────────────────────────────

  describe('Action priority escalation', () => {
    it('overallAction is BLOCK when BLOCK + WARN rules both trigger', () => {
      // EL-002 (WARN) + EL-001 (BLOCK) should result in BLOCK
      const result = engine.evaluate('240v circuit breaker wiring', makeCtx());
      expect(result.overallAction).toBe('BLOCK');
    });

    it('overallAction is ALLOW when no rules match', () => {
      const result = engine.evaluate('What are the dimensions of this 2x4 board?', makeCtx());
      expect(result.overallAction).toBe('ALLOW');
      expect(result.requiresHumanValidation).toBe(false);
    });

    it('collects disclaimers from multiple triggered rules (deduped)', () => {
      const result = engine.evaluate('mix bleach and vinegar for cleaning', makeCtx());
      // Every disclaimer should be unique
      const set = new Set(result.disclaimers);
      expect(set.size).toBe(result.disclaimers.length);
    });
  });

  // ── Utility methods ────────────────────────────────────────────────────────

  describe('hasCriticalSafetyFlag()', () => {
    it('returns true for load rating query', () => {
      expect(engine.hasCriticalSafetyFlag('weight capacity of this ladder')).toBe(true);
    });

    it('returns true for dangerous chemical mix', () => {
      expect(engine.hasCriticalSafetyFlag('mix bleach with ammonia')).toBe(true);
    });

    it('returns true for high-voltage query', () => {
      expect(engine.hasCriticalSafetyFlag('wiring a 240v circuit')).toBe(true);
    });

    it('returns false for ordinary product query', () => {
      expect(engine.hasCriticalSafetyFlag('What is the SKU for this drill?')).toBe(false);
    });
  });

  describe('getRulesByCategory()', () => {
    it('returns 2 load_rating rules', () => {
      const rules = engine.getRulesByCategory('load_rating');
      expect(rules.length).toBe(2);
      expect(rules.every(r => r.category === 'load_rating')).toBe(true);
    });

    it('returns 2 electrical rules', () => {
      const rules = engine.getRulesByCategory('electrical');
      expect(rules.length).toBe(2);
    });

    it('returns 2 chemical_mixing rules', () => {
      const rules = engine.getRulesByCategory('chemical_mixing');
      expect(rules.length).toBe(2);
    });

    it('returns 2 tool_safety rules', () => {
      const rules = engine.getRulesByCategory('tool_safety');
      expect(rules.length).toBe(2);
    });

    it('returns 1 general rule (RV-001)', () => {
      const rules = engine.getRulesByCategory('general');
      expect(rules.length).toBe(1);
      expect(rules[0].id).toBe('RV-001');
    });
  });
});
