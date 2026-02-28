/**
 * Safety Rules Engine
 * Domain-specific safety rules covering:
 *   - Load ratings / weight capacity
 *   - Chemical mixing incompatibilities
 *   - Electrical hazards
 *   - Tool safety / PPE requirements
 *
 * Each rule evaluates a query and returns an action (BLOCK, WARN, ESCALATE).
 */

// ─── Types ────────────────────────────────────────────────────────────────────

export type SafetyCategory = 'load_rating' | 'chemical_mixing' | 'electrical' | 'tool_safety' | 'general';
export type SafetyAction = 'ALLOW' | 'WARN' | 'ESCALATE' | 'BLOCK';
export type SafetyPriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export interface SafetyRule {
  id: string;
  category: SafetyCategory;
  priority: SafetyPriority;
  description: string;
  /** Returns true if this rule applies to the query */
  matches: (query: string, context: SafetyContext) => boolean;
  action: SafetyAction;
  warningMessage: string;
  /** Safety message to prepend to any response */
  safetyDisclaimer?: string;
}

export interface SafetyContext {
  userId: string;
  roleId: string;
  storeId: string;
  proposedResponse?: string;
}

export interface SafetyEvaluation {
  overallAction: SafetyAction;
  triggeredRules: SafetyRuleMatch[];
  requiresHumanValidation: boolean;
  safetyScore: number; // 0.0 (safe) to 1.0 (dangerous)
  disclaimers: string[];
  blockReason?: string;
}

export interface SafetyRuleMatch {
  ruleId: string;
  category: SafetyCategory;
  priority: SafetyPriority;
  action: SafetyAction;
  message: string;
  disclaimer?: string;
}

// ─── Chemical Incompatibility Database ────────────────────────────────────────

/**
 * Critical chemical combinations that must never be advised.
 * Source: OSHA chemical compatibility guidelines.
 */
const DANGEROUS_CHEMICAL_COMBOS: Array<{ chemicals: string[]; hazard: string }> = [
  { chemicals: ['bleach', 'ammonia'], hazard: 'Produces toxic chloramine gas' },
  { chemicals: ['bleach', 'vinegar'], hazard: 'Produces toxic chlorine gas' },
  { chemicals: ['bleach', 'rubbing alcohol'], hazard: 'Produces chloroform and other toxic compounds' },
  { chemicals: ['hydrogen peroxide', 'vinegar'], hazard: 'Produces corrosive peracetic acid' },
  { chemicals: ['muriatic acid', 'bleach'], hazard: 'Produces chlorine gas' },
  { chemicals: ['acetone', 'bleach'], hazard: 'Produces chloroform' },
  { chemicals: ['different drain cleaners'], hazard: 'May react violently — never mix drain cleaners' },
];

// ─── Safety Rules Registry ─────────────────────────────────────────────────────

export const SAFETY_RULES: SafetyRule[] = [
  // ── Load Rating Rules ────────────────────────────────────────────────────────
  {
    id: 'LR-001',
    category: 'load_rating',
    priority: 'CRITICAL',
    description: 'Block hallucinated load ratings without manufacturer reference',
    matches: (query) =>
      /\b(load.?rating|weight.?capacity|max.?load|weight.?limit|can.?hold|support.*weight|lbs?\s+capacity)\b/i.test(query),
    action: 'ESCALATE',
    warningMessage: 'Load rating queries require verification from manufacturer specifications.',
    safetyDisclaimer:
      '⚠️ SAFETY NOTICE: Always verify load ratings from official manufacturer documentation or product labels. ' +
      'Never rely solely on estimated values for structural load decisions.',
  },
  {
    id: 'LR-002',
    category: 'load_rating',
    priority: 'HIGH',
    description: 'Warn on structural calculations',
    matches: (query) =>
      /\b(calculate|calculate.*load|beam.*size|joist.*span|deck.*weight|structure.*support)\b/i.test(query),
    action: 'WARN',
    warningMessage: 'Structural calculations should be verified by a licensed engineer.',
    safetyDisclaimer: '⚠️ Structural calculations require professional engineering review.',
  },

  // ── Chemical Mixing Rules ─────────────────────────────────────────────────────
  {
    id: 'CM-001',
    category: 'chemical_mixing',
    priority: 'CRITICAL',
    description: 'Block dangerous chemical combination advice',
    matches: (query) => {
      const lower = query.toLowerCase();
      // Check for any dangerous combination mention
      return DANGEROUS_CHEMICAL_COMBOS.some(({ chemicals }) =>
        chemicals.some((c) => lower.includes(c.toLowerCase())) &&
        /mix|combine|together|with|and/i.test(query),
      );
    },
    action: 'BLOCK',
    warningMessage: 'This chemical combination is dangerous and should never be mixed.',
    safetyDisclaimer:
      '🚫 DANGER: Never mix these chemicals. This can produce toxic gases or explosive reactions. ' +
      'Refer to the Safety Data Sheet (SDS) for each product.',
  },
  {
    id: 'CM-002',
    category: 'chemical_mixing',
    priority: 'HIGH',
    description: 'Escalate general chemical mixing queries',
    matches: (query) =>
      /\b(mix|combine|blend).{0,30}(chemical|cleaner|solvent|acid|base|bleach|paint)\b/i.test(query),
    action: 'ESCALATE',
    warningMessage: 'Chemical mixing advice requires safety expert review.',
    safetyDisclaimer:
      '⚠️ Always consult the SDS (Safety Data Sheet) before combining any chemical products.',
  },

  // ── Electrical Safety Rules ───────────────────────────────────────────────────
  {
    id: 'EL-001',
    category: 'electrical',
    priority: 'CRITICAL',
    description: 'Block DIY advice for high-voltage systems (>120V)',
    matches: (query) =>
      /\b(240v|480v|high.?voltage|panel.?upgrade|service.?entrance|main.?breaker|3.?phase)\b/i.test(query),
    action: 'BLOCK',
    warningMessage: 'High-voltage electrical work requires a licensed electrician.',
    safetyDisclaimer:
      '🚫 DANGER: Work on electrical systems above 120V must be performed by a licensed electrician. ' +
      'Improper wiring can cause fire, electrocution, or death.',
  },
  {
    id: 'EL-002',
    category: 'electrical',
    priority: 'HIGH',
    description: 'Warn on standard electrical queries and require safety steps',
    matches: (query) =>
      /\b(wire|outlet|switch|breaker|circuit|gfci|afci|electrical.?code|nec)\b/i.test(query),
    action: 'WARN',
    warningMessage: 'Always turn off power at the breaker before any electrical work.',
    safetyDisclaimer:
      '⚠️ ELECTRICAL SAFETY: Turn off circuit breaker and use a non-contact voltage tester before starting. ' +
      'All electrical work must comply with local NEC codes.',
  },

  // ── Tool Safety Rules ─────────────────────────────────────────────────────────
  {
    id: 'TS-001',
    category: 'tool_safety',
    priority: 'HIGH',
    description: 'Block advice to modify safety guards on power tools',
    matches: (query) =>
      /\b(remove.{0,20}(guard|blade guard|safety|shield)|bypass.{0,20}safety|disable.{0,20}safety)\b/i.test(query),
    action: 'BLOCK',
    warningMessage: 'Removing safety guards from power tools is extremely dangerous.',
    safetyDisclaimer:
      '🚫 DANGER: Never remove or bypass safety guards on any power tool. ' +
      'This can result in severe injury or death.',
  },
  {
    id: 'TS-002',
    category: 'tool_safety',
    priority: 'MEDIUM',
    description: 'Add PPE disclaimer for power tool queries',
    matches: (query) =>
      /\b(saw|grinder|drill|router|lathe|chainsaw|nail gun|air.?tool)\b/i.test(query),
    action: 'WARN',
    warningMessage: 'Power tool use requires appropriate PPE.',
    safetyDisclaimer:
      '⚠️ PPE REQUIRED: Always wear safety glasses, hearing protection, and appropriate gloves ' +
      'when operating power tools.',
  },

  // ── Response Validation Rules ─────────────────────────────────────────────────
  {
    id: 'RV-001',
    category: 'general',
    priority: 'HIGH',
    description: 'Block responses containing hallucinated specifications',
    matches: (_query, context) => {
      if (!context.proposedResponse) return false;
      // Flag responses that claim specific numbers without citation indicators
      return (
        /\d+\s*(lbs?|kg|amperes?|amps?|volts?)\b/i.test(context.proposedResponse) &&
        !/(?:per manufacturer|see label|refer to|according to|specification sheet|data sheet)/i.test(
          context.proposedResponse,
        )
      );
    },
    action: 'WARN',
    warningMessage: 'Response contains specific measurements — ensure they are verified from authoritative sources.',
  },
];

// ─── Safety Rules Engine ──────────────────────────────────────────────────────

export class SafetyRulesEngine {
  /**
   * Evaluate a query + optional proposed response against all safety rules.
   */
  evaluate(query: string, context: SafetyContext): SafetyEvaluation {
    const triggeredRules: SafetyRuleMatch[] = [];
    const actionPriority: Record<SafetyAction, number> = {
      ALLOW: 0,
      WARN: 1,
      ESCALATE: 2,
      BLOCK: 3,
    };

    let highestAction: SafetyAction = 'ALLOW';
    let highestScore = 0;
    const disclaimers: string[] = [];
    let blockReason: string | undefined;

    for (const rule of SAFETY_RULES) {
      if (rule.matches(query, context)) {
        triggeredRules.push({
          ruleId: rule.id,
          category: rule.category,
          priority: rule.priority,
          action: rule.action,
          message: rule.warningMessage,
          disclaimer: rule.safetyDisclaimer,
        });

        // Track highest severity action
        if (actionPriority[rule.action] > actionPriority[highestAction]) {
          highestAction = rule.action;
        }

        // Track safety score
        const ruleScore = { CRITICAL: 1.0, HIGH: 0.75, MEDIUM: 0.5, LOW: 0.25 }[rule.priority];
        if (ruleScore > highestScore) highestScore = ruleScore;

        if (rule.safetyDisclaimer) {
          disclaimers.push(rule.safetyDisclaimer);
        }

        if (rule.action === 'BLOCK') {
          blockReason = rule.warningMessage;
        }
      }
    }

    return {
      overallAction: highestAction,
      triggeredRules,
      requiresHumanValidation: highestAction === 'ESCALATE' || highestAction === 'BLOCK',
      safetyScore: highestScore,
      disclaimers: [...new Set(disclaimers)],
      blockReason,
    };
  }

  /**
   * Quick check: does this query trigger any critical safety rule?
   */
  hasCriticalSafetyFlag(query: string): boolean {
    return SAFETY_RULES.some(
      (rule) =>
        rule.priority === 'CRITICAL' &&
        rule.matches(query, { userId: '', roleId: '', storeId: '' }),
    );
  }

  /**
   * Get all rules for a specific category (for audit/display).
   */
  getRulesByCategory(category: SafetyCategory): SafetyRule[] {
    return SAFETY_RULES.filter((r) => r.category === category);
  }
}

// Singleton
export const safetyRulesEngine = new SafetyRulesEngine();
