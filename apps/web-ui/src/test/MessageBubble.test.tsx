/**
 * Unit tests — MessageBubble component
 */

import React from 'react';
import { describe, it, expect } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { renderWithProviders } from './render.js';
import { MessageBubble } from '../components/chat/MessageBubble.js';
import type { ChatMessage } from '../api/query.js';

const baseUserMsg: ChatMessage = {
  id: 'msg-1',
  role: 'user',
  content: 'What is the return policy?',
  timestamp: new Date().toISOString(),
};

const baseAssistantMsg: ChatMessage = {
  id: 'msg-2',
  role: 'assistant',
  content: 'Our return policy allows 30-day returns on most items.',
  timestamp: new Date().toISOString(),
  agentType: 'policy',
  safetyLevel: 'safe',
  confidenceScore: 0.92,
  sources: [
    { title: 'Policy Manual', excerpt: 'Returns are accepted within 30 days...', confidence: 0.95 },
    { title: 'Store Guide', excerpt: 'For luxury items, returns within 14 days.', confidence: 0.80 },
  ],
};

describe('MessageBubble — user message', () => {
  it('renders user message with data-testid', () => {
    renderWithProviders(<MessageBubble message={baseUserMsg} />);
    expect(screen.getByTestId('message-user')).toBeInTheDocument();
    expect(screen.getByTestId('message-user')).toHaveTextContent('What is the return policy?');
  });

  it('does not render assistant testid for user messages', () => {
    renderWithProviders(<MessageBubble message={baseUserMsg} />);
    expect(screen.queryByTestId('message-assistant')).not.toBeInTheDocument();
  });
});

describe('MessageBubble — assistant message', () => {
  it('renders assistant message content', () => {
    renderWithProviders(<MessageBubble message={baseAssistantMsg} />);
    expect(screen.getByTestId('message-assistant')).toBeInTheDocument();
    expect(screen.getByTestId('message-assistant')).toHaveTextContent('Our return policy allows 30-day');
  });

  it('shows agent type label', () => {
    renderWithProviders(<MessageBubble message={baseAssistantMsg} />);
    expect(screen.getByText('Policy Agent')).toBeInTheDocument();
  });

  it('shows confidence score', () => {
    renderWithProviders(<MessageBubble message={baseAssistantMsg} />);
    expect(screen.getByText(/92% confident/)).toBeInTheDocument();
  });

  it('shows sources toggle button with count', () => {
    renderWithProviders(<MessageBubble message={baseAssistantMsg} />);
    expect(screen.getByText(/2 sources/)).toBeInTheDocument();
  });

  it('expands sources on toggle click', () => {
    renderWithProviders(<MessageBubble message={baseAssistantMsg} />);
    expect(screen.queryAllByTestId('source-card')).toHaveLength(0);
    fireEvent.click(screen.getByText(/2 sources/));
    expect(screen.queryAllByTestId('source-card')).toHaveLength(2);
  });

  it('renders safety alert for blocked messages', () => {
    const blockedMsg: ChatMessage = {
      ...baseAssistantMsg,
      safetyLevel: 'blocked',
      blocked: true,
      blockReason: 'Harmful content detected',
    };
    renderWithProviders(<MessageBubble message={blockedMsg} />);
    expect(screen.getByTestId('safety-alert-blocked')).toBeInTheDocument();
  });

  it('does not render safety alert when safe', () => {
    renderWithProviders(<MessageBubble message={baseAssistantMsg} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
