/**
 * Human-in-the-Loop (HITL) Validation Node
 * Handles safety-critical queries requiring human approval
 * before a response is delivered to the associate.
 *
 * Uses LangGraph's interrupt() mechanism for async human validation.
 */

import { interrupt } from '@langchain/langgraph';
import { AIMessage } from '@langchain/core/messages';
import type { SafetyFlag } from '@saks/shared-types';

import type { GraphStateType } from '../state/graph-state.js';
import { createRedisClient } from '../config/redis.js';

// ─── Escalation TTL ────────────────────────────────────────────────────────────

const ESCALATION_TTL_SECONDS = 300; // 5 min for human response
const PENDING_KEY_PREFIX = 'hitl:pending:';

// ─── Human Validation Node ────────────────────────────────────────────────────

/**
 * HITL node: pauses execution via LangGraph interrupt() and waits for
 * a human validator to approve or override the query.
 */
export async function humanValidationNode(
  state: GraphStateType,
): Promise<Partial<GraphStateType>> {
  const { sessionId, userId, storeId, routingDecision, originalQuery, roleId } = state;

  // Build safety flag for this escalation
  const safetyFlag: SafetyFlag = {
    type: routingDecision?.validationTrigger ?? 'unknown_query',
    severity: getSeverity(routingDecision?.validationTrigger),
    message: `Query requires human validation: "${originalQuery.slice(0, 200)}"`,
    raisedAt: new Date().toISOString(),
    resolved: false,
  };

  // Publish escalation request to Redis for the validator UI to pick up
  const redis = createRedisClient();
  const escalationPayload = {
    sessionId,
    userId,
    storeId,
    roleId,
    query: originalQuery,
    validationTrigger: routingDecision?.validationTrigger,
    severity: safetyFlag.severity,
    requestedAt: new Date().toISOString(),
  };

  await redis.setex(
    `${PENDING_KEY_PREFIX}${sessionId}`,
    ESCALATION_TTL_SECONDS,
    JSON.stringify(escalationPayload),
  );

  // Publish to pub/sub for real-time notification to validator dashboards
  await redis.publish(
    `hitl:escalation:${storeId}`,
    JSON.stringify(escalationPayload),
  );

  // LangGraph interrupt: suspends the graph here and waits for resume
  // The validator will call the graph resume endpoint with their response
  const humanResponse = interrupt({
    type: 'safety_validation',
    sessionId,
    message: `Safety validation required for query type: ${routingDecision?.validationTrigger ?? 'unknown'}`,
    query: originalQuery,
    validationTrigger: routingDecision?.validationTrigger,
  });

  // Execution resumes here after human responds
  const validatorResponse = humanResponse as {
    approved: boolean;
    validatorId: string;
    validatorRole: string;
    notes?: string;
  };

  // Clean up pending escalation
  await redis.del(`${PENDING_KEY_PREFIX}${sessionId}`);

  // Mark safety flag as resolved
  safetyFlag.resolved = validatorResponse.approved;

  if (!validatorResponse.approved) {
    // Human rejected: return safe decline message
    const declineMessage =
      `For safety, this query has been escalated and requires further review. ` +
      `Please contact your supervisor (${validatorResponse.notes ?? 'no additional notes'}).`;

    return {
      messages: [new AIMessage({ content: declineMessage, name: 'human_validation' })],
      finalAnswer: declineMessage,
      humanValidationRequired: false,
      humanValidationResponse: {
        validatorId: validatorResponse.validatorId,
        validatorRole: validatorResponse.validatorRole as never,
        approved: false,
        notes: validatorResponse.notes,
        respondedAt: new Date().toISOString(),
      },
      safetyFlags: [{ ...safetyFlag, resolved: false }],
      agentStatus: 'completed',
      confidenceScore: 1.0, // Human reviewed
    };
  }

  // Human approved: continue to the target agent
  return {
    humanValidationRequired: false,
    humanValidationResponse: {
      validatorId: validatorResponse.validatorId,
      validatorRole: validatorResponse.validatorRole as never,
      approved: true,
      notes: validatorResponse.notes,
      respondedAt: new Date().toISOString(),
    },
    safetyFlags: [safetyFlag],
    agentStatus: 'processing',
    currentAgent: state.routingDecision?.primaryAgent ?? 'fallback',
  };
}

/**
 * Conditional edge after human validation.
 * If approved: go to target agent. If rejected: END.
 */
export function humanValidationEdge(state: GraphStateType): string {
  if (state.humanValidationResponse && !state.humanValidationResponse.approved) {
    return '__end__';
  }
  return state.routingDecision?.primaryAgent ?? 'fallback';
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getSeverity(
  trigger: string | undefined,
): SafetyFlag['severity'] {
  switch (trigger) {
    case 'chemical_mixing':
    case 'electrical_hazard':
      return 'critical';
    case 'load_rating':
    case 'tool_safety':
      return 'high';
    case 'safety_critical':
      return 'high';
    default:
      return 'medium';
  }
}
