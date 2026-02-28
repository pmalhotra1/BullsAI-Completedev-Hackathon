/**
 * Query / Chat API — send queries, fetch conversation history, manage sessions
 */

import { api } from './client.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export type SafetyLevel = 'safe' | 'warn' | 'escalate' | 'blocked';
export type AgentType = 'product' | 'policy' | 'training' | 'inventory' | 'fallback';

export interface SourceDocument {
  title: string;
  excerpt: string;
  url?: string;
  confidence: number;
  category?: string;
}

export interface SafetyEvaluation {
  overallAction: string;
  layers: { layer: string; action: string; reason?: string }[];
  piiDetected?: boolean;
  contentRedacted?: boolean;
}

export interface QueryResponse {
  sessionId: string;
  messageId: string;
  answer: string;
  handledBy: AgentType;
  confidenceScore: number;
  safetyLevel: SafetyLevel;
  blocked: boolean;
  blockReason?: string;
  safetyEvaluation?: SafetyEvaluation;
  sources: SourceDocument[];
  piiDetected?: boolean;
  contentRedacted?: boolean;
  processingTimeMs: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  agentType?: AgentType;
  safetyLevel?: SafetyLevel;
  confidenceScore?: number;
  sources?: SourceDocument[];
  blocked?: boolean;
  blockReason?: string;
}

export interface ConversationSummary {
  sessionId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  lastMessage?: string;
}

export interface ConversationDetail {
  sessionId: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

// ─── API calls ────────────────────────────────────────────────────────────────

export const queryApi = {
  /** Send a query — creates a new session if sessionId is undefined */
  send: (params: {
    text: string;
    sessionId?: string;
    storeId?: string;
  }) =>
    api.post<QueryResponse>('/query', {
      text: params.text,
      modality: 'text',
      ...(params.sessionId ? { sessionId: params.sessionId } : {}),
      storeContext: { storeId: params.storeId ?? 'default' },
    }),

  /** List recent conversations for the current user */
  listConversations: (limit = 20, offset = 0) =>
    api.get<{ conversations: ConversationSummary[]; total: number }>(
      `/conversations?limit=${limit}&offset=${offset}`,
    ),

  /** Get full message history for a session */
  getConversation: (sessionId: string) =>
    api.get<ConversationDetail>(`/conversations/${sessionId}`),

  /** Delete a conversation session */
  deleteConversation: (sessionId: string) =>
    api.delete<void>(`/conversations/${sessionId}`),
};
