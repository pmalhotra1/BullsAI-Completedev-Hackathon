/**
 * Chat Zustand Store
 *
 * Manages the active chat session: message history, streaming state,
 * session ID, and selected conversation.
 */

import { create } from 'zustand';
import { type ChatMessage, type QueryResponse, queryApi } from '../api/query.js';
import { nanoid } from 'nanoid';

// ─── State Shape ──────────────────────────────────────────────────────────────

interface ChatState {
  sessionId: string | null;
  messages: ChatMessage[];
  isLoading: boolean;
  error: string | null;
  /** Streamed partial text while awaiting response */
  pendingText: string;
  /** Session list for the history sidebar */
  conversationIds: string[];
}

interface ChatActions {
  sendMessage: (text: string, storeId?: string) => Promise<void>;
  startNewSession: () => void;
  loadSession: (sessionId: string) => Promise<void>;
  clearError: () => void;
  reset: () => void;
}

type ChatStore = ChatState & ChatActions;

// ─── Helper: build message objects ───────────────────────────────────────────

function userMessage(text: string): ChatMessage {
  return {
    id: nanoid(),
    role: 'user',
    content: text,
    timestamp: new Date().toISOString(),
  };
}

function assistantMessage(resp: QueryResponse): ChatMessage {
  return {
    id: resp.messageId,
    role: 'assistant',
    content: resp.blocked ? (resp.blockReason ?? 'This query has been blocked by safety guardrails.') : resp.answer,
    timestamp: new Date().toISOString(),
    agentType: resp.handledBy,
    safetyLevel: resp.safetyLevel,
    confidenceScore: resp.confidenceScore,
    sources: resp.sources,
    blocked: resp.blocked,
    blockReason: resp.blockReason,
  };
}

// ─── Store ────────────────────────────────────────────────────────────────────

export const useChatStore = create<ChatStore>((set, get) => ({
  // ── Initial state ────────────────────────────────────────────────────────
  sessionId: null,
  messages: [],
  isLoading: false,
  error: null,
  pendingText: '',
  conversationIds: [],

  // ── Actions ──────────────────────────────────────────────────────────────

  sendMessage: async (text, storeId) => {
    const userMsg = userMessage(text);
    set((s) => ({
      messages: [...s.messages, userMsg],
      isLoading: true,
      error: null,
      pendingText: '',
    }));

    try {
      const resp = await queryApi.send({
        text,
        sessionId: get().sessionId ?? undefined,
        storeId,
      });

      const asstMsg = assistantMessage(resp);
      set((s) => ({
        messages: [...s.messages, asstMsg],
        sessionId: resp.sessionId,
        isLoading: false,
        pendingText: '',
      }));
    } catch (err) {
      set({
        isLoading: false,
        error: (err as Error).message,
        pendingText: '',
      });
    }
  },

  startNewSession: () => {
    set({
      sessionId: null,
      messages: [],
      error: null,
      pendingText: '',
    });
  },

  loadSession: async (sessionId) => {
    set({ isLoading: true, error: null });
    try {
      const detail = await queryApi.getConversation(sessionId);
      set({
        sessionId: detail.sessionId,
        messages: detail.messages,
        isLoading: false,
      });
    } catch (err) {
      set({ isLoading: false, error: (err as Error).message });
    }
  },

  clearError: () => set({ error: null }),

  reset: () => set({
    sessionId: null,
    messages: [],
    isLoading: false,
    error: null,
    pendingText: '',
    conversationIds: [],
  }),
}));

// ─── Selectors ────────────────────────────────────────────────────────────────

export const selectHasMessages = (s: ChatStore) => s.messages.length > 0;
export const selectLastMessage = (s: ChatStore) =>
  s.messages.length > 0 ? s.messages[s.messages.length - 1] : null;
