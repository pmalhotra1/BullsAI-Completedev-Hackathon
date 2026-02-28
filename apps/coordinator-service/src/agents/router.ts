/**
 * Query Router Node
 * Classifies incoming query and produces a RoutingDecision.
 * Uses role context to filter eligible agents.
 */

import { ChatOpenAI } from '@langchain/openai';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { z } from 'zod';
import {
  AGENT_CAPABILITIES,
  ROLE_REGISTRY,
  type AgentType,
  type RoutingDecision,
  type RoleId,
} from '@saks/shared-types';

import type { GraphStateType } from '../state/graph-state.js';

// ─── Routing Schema ───────────────────────────────────────────────────────────

const RoutingOutputSchema = z.object({
  primaryAgent: z.enum([
    'product', 'inventory', 'safety', 'policy', 'training', 'analytics', 'fallback',
  ] as const),
  fallbackAgents: z.array(z.enum([
    'product', 'inventory', 'safety', 'policy', 'training', 'analytics', 'fallback',
  ] as const)),
  confidence: z.number().min(0).max(1),
  requiresHumanValidation: z.boolean(),
  validationTrigger: z.enum([
    'safety_critical', 'load_rating', 'chemical_mixing', 'electrical_hazard',
    'tool_safety', 'unknown_query', 'low_confidence',
  ]).optional(),
  queryCategory: z.string(),
  reasoning: z.string(),
});

// ─── System Prompt ────────────────────────────────────────────────────────────

const ROUTER_SYSTEM_PROMPT = `You are the Coordinator Agent for a retail store associate knowledge system.
Your job is to classify incoming queries and route them to the correct specialist agent.

Available agents:
- product: Product specifications, pricing, comparisons, SKU lookup
- inventory: Real-time stock levels, availability, location in store
- safety: Safety procedures, PPE requirements, chemical/load/electrical hazards
- policy: Return policies, warranties, store procedures
- training: Learning recommendations, onboarding, skill development
- analytics: Store performance metrics, knowledge gaps (managers only)
- fallback: Unrecognized or ambiguous queries

CRITICAL SAFETY RULES - Set requiresHumanValidation=true when query involves:
- Specific load ratings or weight limits (load_rating)
- Mixing chemicals or cleaning agents (chemical_mixing)
- Electrical wiring or high-voltage work (electrical_hazard)
- Operating heavy machinery or power tools (tool_safety)
- Any query with confidence < 0.5 (low_confidence)

Always return a JSON response matching the schema.`;

// ─── Router Node Function ─────────────────────────────────────────────────────

export async function routerNode(
  state: GraphStateType,
): Promise<Partial<GraphStateType>> {
  const query = state.originalQuery;
  const roleId = state.roleId;
  const roleLevel = ROLE_REGISTRY[roleId].level;

  // Filter agents accessible by this role
  const eligibleAgents = Object.entries(AGENT_CAPABILITIES)
    .filter(([agentType, cap]) => {
      if (agentType === 'coordinator') return false;
      return cap.minRoleLevel <= roleLevel;
    })
    .map(([agentType]) => agentType as AgentType);

  // Build context-aware user message
  const userMessage = `
Query: "${query}"
User Role: ${roleId}
Store ID: ${state.storeId}
Eligible Agents: ${eligibleAgents.join(', ')}

Classify this query and select the best agent.
  `.trim();

  try {
    const llm = new ChatOpenAI({
      model: process.env['OPENAI_MODEL'] ?? 'gpt-4o',
      temperature: 0,
      maxTokens: 500,
    });

    const llmWithStructuredOutput = llm.withStructuredOutput(RoutingOutputSchema, {
      name: 'route_query',
    });

    const result = await llmWithStructuredOutput.invoke([
      new SystemMessage(ROUTER_SYSTEM_PROMPT),
      new HumanMessage(userMessage),
    ]);

    // Ensure selected agent is eligible for this role
    const primaryAgent = eligibleAgents.includes(result.primaryAgent)
      ? result.primaryAgent
      : 'fallback';

    const routingDecision: RoutingDecision = {
      primaryAgent,
      fallbackAgents: result.fallbackAgents.filter((a) => eligibleAgents.includes(a)),
      confidence: result.confidence,
      requiresHumanValidation: result.requiresHumanValidation,
      validationTrigger: result.validationTrigger,
      reasoning: result.reasoning,
    };

    return {
      routingDecision,
      currentAgent: primaryAgent,
      queryCategory: result.queryCategory,
      humanValidationRequired: result.requiresHumanValidation,
      confidenceScore: result.confidence,
      agentStatus: 'processing',
    };
  } catch (err) {
    console.error('[Router] Routing failed, using fallback:', err);
    return {
      routingDecision: {
        primaryAgent: 'fallback',
        fallbackAgents: [],
        confidence: 0.0,
        requiresHumanValidation: false,
        reasoning: 'Router failed, using fallback',
      },
      currentAgent: 'fallback',
      queryCategory: 'unknown',
      humanValidationRequired: false,
      confidenceScore: 0.0,
      agentStatus: 'processing',
    };
  }
}

/**
 * Conditional edge: determines next node after routing.
 */
export function routingEdge(state: GraphStateType): string {
  if (state.humanValidationRequired) {
    return 'human_validation';
  }
  return state.routingDecision?.primaryAgent ?? 'fallback';
}
