/**
 * Unit tests — chat-store (Zustand)
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from '@testing-library/react';
import { useChatStore, selectHasMessages, selectLastMessage } from '../store/chat-store.js';

// Mock queryApi
vi.mock('../api/query.js', () => ({
  queryApi: {
    send: vi.fn(),
    listConversations: vi.fn(),
    getConversation: vi.fn(),
    deleteConversation: vi.fn(),
  },
}));

import { queryApi } from '../api/query.js';

const mockResponse = {
  sessionId: 'sess-1',
  messageId: 'msg-asst-1',
  answer: 'Our return policy allows 30-day returns.',
  handledBy: 'policy' as const,
  confidenceScore: 0.9,
  safetyLevel: 'safe' as const,
  blocked: false,
  sources: [],
  processingTimeMs: 120,
};

describe('useChatStore — sendMessage', () => {
  beforeEach(() => {
    act(() => useChatStore.getState().reset());
    vi.clearAllMocks();
  });

  it('appends user message immediately', async () => {
    vi.mocked(queryApi.send).mockResolvedValueOnce(mockResponse);
    await act(async () => {
      await useChatStore.getState().sendMessage('What is the return policy?');
    });
    const msgs = useChatStore.getState().messages;
    expect(msgs[0]?.role).toBe('user');
    expect(msgs[0]?.content).toBe('What is the return policy?');
  });

  it('appends assistant message after response', async () => {
    vi.mocked(queryApi.send).mockResolvedValueOnce(mockResponse);
    await act(async () => {
      await useChatStore.getState().sendMessage('What is the return policy?');
    });
    const msgs = useChatStore.getState().messages;
    expect(msgs).toHaveLength(2);
    expect(msgs[1]?.role).toBe('assistant');
    expect(msgs[1]?.content).toContain('30-day returns');
  });

  it('sets sessionId from response', async () => {
    vi.mocked(queryApi.send).mockResolvedValueOnce(mockResponse);
    await act(async () => {
      await useChatStore.getState().sendMessage('test');
    });
    expect(useChatStore.getState().sessionId).toBe('sess-1');
  });

  it('sets error on API failure', async () => {
    vi.mocked(queryApi.send).mockRejectedValueOnce(new Error('Network error'));
    await act(async () => {
      await useChatStore.getState().sendMessage('test');
    });
    expect(useChatStore.getState().error).toBe('Network error');
    expect(useChatStore.getState().isLoading).toBe(false);
  });

  it('uses blocked answer for blocked responses', async () => {
    vi.mocked(queryApi.send).mockResolvedValueOnce({
      ...mockResponse,
      blocked: true,
      blockReason: 'Harmful query',
      safetyLevel: 'blocked',
    });
    await act(async () => {
      await useChatStore.getState().sendMessage('bad query');
    });
    const last = useChatStore.getState().messages.at(-1);
    expect(last?.content).toBe('Harmful query');
    expect(last?.blocked).toBe(true);
  });
});

describe('useChatStore — startNewSession', () => {
  it('clears messages and sessionId', () => {
    act(() => useChatStore.setState({ sessionId: 'abc', messages: [{ id: '1', role: 'user', content: 'hi', timestamp: '' }] }));
    act(() => useChatStore.getState().startNewSession());
    expect(useChatStore.getState().messages).toHaveLength(0);
    expect(useChatStore.getState().sessionId).toBeNull();
  });
});

describe('Selectors', () => {
  beforeEach(() => act(() => useChatStore.getState().reset()));

  it('selectHasMessages returns false for empty store', () => {
    expect(selectHasMessages(useChatStore.getState())).toBe(false);
  });

  it('selectLastMessage returns null for empty store', () => {
    expect(selectLastMessage(useChatStore.getState())).toBeNull();
  });

  it('selectLastMessage returns last message when present', async () => {
    vi.mocked(queryApi.send).mockResolvedValueOnce(mockResponse);
    await act(async () => { await useChatStore.getState().sendMessage('hello'); });
    const last = selectLastMessage(useChatStore.getState());
    expect(last?.role).toBe('assistant');
  });
});
