/**
 * Fallback Agent Node
 * Handles unrecognized queries, low confidence responses,
 * and provides graceful degradation with escalation guidance.
 */

import { ChatOpenAI } from '@langchain/openai';
import { HumanMessage, SystemMessage, AIMessage } from '@langchain/core/messages';
import { ROLE_REGISTRY } from '@saks/shared-types';

import type { GraphStateType } from '../state/graph-state.js';

// ─── Fallback Prompts ─────────────────────────────────────────────────────────

const FALLBACK_SYSTEM_PROMPT = `You are a helpful retail store assistant fallback agent.
The primary agent could not confidently answer this query.

Your job:
1. Provide the best possible answer with what you know
2. Be honest about uncertainty - never fabricate product specs, load ratings, or safety information
3. Suggest who the associate should contact for accurate information
4. Offer alternative ways to find the answer (department manager, product label, manufacturer)

CRITICAL: Never provide:
- Specific load ratings without verified data
- Chemical mixing instructions
- Electrical specifications
- Medical or emergency advice

Always end with a suggested next step if uncertain.`;

// ─── Fallback Agent Node ──────────────────────────────────────────────────────

export async function fallbackAgentNode(
  state: GraphStateType,
): Promise<Partial<GraphStateType>> {
  const query = state.originalQuery;
  const roleId = state.roleId;
  const roleLevel = ROLE_REGISTRY[roleId].level;

  // Build context from conversation history
  const conversationHistory = state.messages
    .slice(-4) // last 4 messages for context
    .map((m) => {
      if (m instanceof HumanMessage) return `User: ${String(m.content)}`;
      if (m instanceof AIMessage) return `Assistant: ${String(m.content)}`;
      return '';
    })
    .filter(Boolean)
    .join('\n');

  const userMessage = `
Query: "${query}"
Associate Role Level: ${roleLevel} (${roleId})
${conversationHistory ? `\nRecent conversation:\n${conversationHistory}` : ''}

Please provide the best possible response while being transparent about limitations.
  `.trim();

  try {
    const llm = new ChatOpenAI({
      model: process.env['OPENAI_MODEL'] ?? 'gpt-4o',
      temperature: 0.3,
      maxTokens: 800,
    });

    const response = await llm.invoke([
      new SystemMessage(FALLBACK_SYSTEM_PROMPT),
      new HumanMessage(userMessage),
    ]);

    const answerText = typeof response.content === 'string'
      ? response.content
      : JSON.stringify(response.content);

    return {
      messages: [new AIMessage({ content: answerText, name: 'fallback_agent' })],
      finalAnswer: answerText,
      currentAgent: 'fallback',
      agentStatus: 'completed',
      confidenceScore: 0.3,
    };
  } catch (err) {
    const fallbackMessage =
      'I\'m unable to process your request at this moment. ' +
      'Please contact your department manager or check the product label directly. ' +
      'For safety-critical questions, always consult your supervisor.';

    console.error('[FallbackAgent] Error:', err);

    return {
      messages: [new AIMessage({ content: fallbackMessage, name: 'fallback_agent' })],
      finalAnswer: fallbackMessage,
      currentAgent: 'fallback',
      agentStatus: 'completed',
      confidenceScore: 0.0,
    };
  }
}
