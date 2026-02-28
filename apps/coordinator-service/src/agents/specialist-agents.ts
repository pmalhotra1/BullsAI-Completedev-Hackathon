/**
 * Specialist Agent Nodes (Stubs for Phase 1)
 * Each agent calls its respective microservice.
 * Full RAG integration happens in Phase 2.
 */

import { AIMessage } from '@langchain/core/messages';
import type { GraphStateType } from '../state/graph-state.js';

// ─── Generic Agent Caller ─────────────────────────────────────────────────────

async function callAgentService(
  serviceUrl: string,
  state: GraphStateType,
): Promise<string> {
  const response = await fetch(`${serviceUrl}/process`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-User-Id': state.userId,
      'X-Role-Id': state.roleId,
      'X-Store-Id': state.storeId,
      'X-Session-Id': state.sessionId,
    },
    body: JSON.stringify({
      query: state.originalQuery,
      permissions: state.permissions,
      context: state.ragContext,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new Error(`Agent service error: ${response.statusText}`);
  }

  const data = (await response.json()) as { answer: string };
  return data.answer;
}

// ─── Product Agent Node ───────────────────────────────────────────────────────

export async function productAgentNode(
  state: GraphStateType,
): Promise<Partial<GraphStateType>> {
  try {
    const url = process.env['PRODUCT_AGENT_URL'] ?? 'http://product-agent:4001';
    const answer = await callAgentService(url, state);

    return {
      messages: [new AIMessage({ content: answer, name: 'product_agent' })],
      finalAnswer: answer,
      currentAgent: 'product',
      agentStatus: 'completed',
      confidenceScore: 0.85,
    };
  } catch (err) {
    console.error('[ProductAgent] Error:', err);
    return productAgentFallback(state);
  }
}

function productAgentFallback(state: GraphStateType): Partial<GraphStateType> {
  const msg = `I couldn't retrieve product information for "${state.originalQuery.slice(0, 100)}". ` +
    'Please check the product label or consult a department manager.';
  return {
    messages: [new AIMessage({ content: msg, name: 'product_agent' })],
    finalAnswer: msg,
    currentAgent: 'product',
    agentStatus: 'completed',
    confidenceScore: 0.2,
  };
}

// ─── Inventory Agent Node ─────────────────────────────────────────────────────

export async function inventoryAgentNode(
  state: GraphStateType,
): Promise<Partial<GraphStateType>> {
  try {
    const url = process.env['INVENTORY_AGENT_URL'] ?? 'http://inventory-agent:4002';
    const answer = await callAgentService(url, state);

    return {
      messages: [new AIMessage({ content: answer, name: 'inventory_agent' })],
      finalAnswer: answer,
      currentAgent: 'inventory',
      agentStatus: 'completed',
      confidenceScore: 0.9, // Inventory is deterministic (real-time API)
    };
  } catch (err) {
    console.error('[InventoryAgent] Error:', err);
    const msg = 'Unable to check inventory at this time. Please use the handheld scanner or check the POS system.';
    return {
      messages: [new AIMessage({ content: msg, name: 'inventory_agent' })],
      finalAnswer: msg,
      currentAgent: 'inventory',
      agentStatus: 'completed',
      confidenceScore: 0.0,
    };
  }
}

// ─── Safety Agent Node ────────────────────────────────────────────────────────

export async function safetyAgentNode(
  state: GraphStateType,
): Promise<Partial<GraphStateType>> {
  try {
    const url = process.env['SAFETY_AGENT_URL'] ?? 'http://safety-agent:4003';
    const answer = await callAgentService(url, state);

    return {
      messages: [new AIMessage({ content: answer, name: 'safety_agent' })],
      finalAnswer: answer,
      currentAgent: 'safety',
      agentStatus: 'completed',
      confidenceScore: 0.88,
    };
  } catch (err) {
    console.error('[SafetyAgent] Error:', err);
    const msg = 'For safety information, always refer to the product SDS (Safety Data Sheet) ' +
      'available at the safety station, or contact your department manager immediately.';
    return {
      messages: [new AIMessage({ content: msg, name: 'safety_agent' })],
      finalAnswer: msg,
      currentAgent: 'safety',
      agentStatus: 'completed',
      confidenceScore: 0.0,
    };
  }
}

// ─── Policy Agent Node ────────────────────────────────────────────────────────

export async function policyAgentNode(
  state: GraphStateType,
): Promise<Partial<GraphStateType>> {
  try {
    const url = process.env['POLICY_AGENT_URL'] ?? 'http://policy-agent:4004';
    const answer = await callAgentService(url, state);

    return {
      messages: [new AIMessage({ content: answer, name: 'policy_agent' })],
      finalAnswer: answer,
      currentAgent: 'policy',
      agentStatus: 'completed',
      confidenceScore: 0.85,
    };
  } catch (err) {
    console.error('[PolicyAgent] Error:', err);
    const msg = 'Unable to retrieve policy information. Please consult the store policy binder or your manager.';
    return {
      messages: [new AIMessage({ content: msg, name: 'policy_agent' })],
      finalAnswer: msg,
      currentAgent: 'policy',
      agentStatus: 'completed',
      confidenceScore: 0.0,
    };
  }
}

// ─── Training Agent Node ──────────────────────────────────────────────────────

export async function trainingAgentNode(
  state: GraphStateType,
): Promise<Partial<GraphStateType>> {
  // Training agent handled inline (no external service in Phase 1)
  const msg = `I can help with training resources on: "${state.originalQuery.slice(0, 100)}". ` +
    'Please check the Learning Hub portal or ask your manager for scheduled training sessions.';

  return {
    messages: [new AIMessage({ content: msg, name: 'training_agent' })],
    finalAnswer: msg,
    currentAgent: 'training',
    agentStatus: 'completed',
    confidenceScore: 0.7,
  };
}
