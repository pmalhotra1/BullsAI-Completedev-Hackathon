/**
 * MessageBubble — renders a single chat message (user or assistant)
 */

import React, { useState } from 'react';
import type { ChatMessage } from '../../api/query.js';
import { SafetyAlert } from './SafetyAlert.js';
import { SourceCard } from './SourceCard.js';

const AGENT_LABELS: Record<string, string> = {
  product:   'Product Agent',
  policy:    'Policy Agent',
  training:  'Training Agent',
  inventory: 'Inventory Agent',
  fallback:  'General Agent',
};

interface MessageBubbleProps {
  message: ChatMessage;
}

export function MessageBubble({ message }: MessageBubbleProps) {
  const [showSources, setShowSources] = useState(false);
  const isUser = message.role === 'user';

  if (isUser) {
    return (
      <div className="flex justify-end animate-slide-up" data-testid="message-user">
        <div className="max-w-[75%] rounded-2xl rounded-tr-sm bg-brand-600 text-white px-4 py-2.5 text-sm shadow-sm">
          {message.content}
        </div>
      </div>
    );
  }

  // Assistant message
  const hasSources = message.sources && message.sources.length > 0;

  return (
    <div className="flex items-start gap-3 animate-slide-up" data-testid="message-assistant">
      {/* Avatar */}
      <div className="shrink-0 h-7 w-7 rounded-full bg-brand-100 border border-brand-200 flex items-center justify-center mt-0.5">
        <svg className="h-3.5 w-3.5 text-brand-700" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
            d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"
          />
        </svg>
      </div>

      <div className="flex-1 min-w-0 space-y-2">
        {/* Agent label + confidence */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-medium text-slate-500">
            {AGENT_LABELS[message.agentType ?? 'fallback'] ?? message.agentType}
          </span>
          {message.confidenceScore !== undefined && (
            <span className="badge bg-slate-100 text-slate-500 text-xs">
              {Math.round(message.confidenceScore * 100)}% confident
            </span>
          )}
          <span className="text-xs text-slate-400">
            {new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
        </div>

        {/* Safety alert (non-safe levels) */}
        {message.safetyLevel && message.safetyLevel !== 'safe' && (
          <SafetyAlert
            level={message.safetyLevel}
            reason={message.blockReason}
          />
        )}

        {/* Message content */}
        <div className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
          {message.content}
        </div>

        {/* Sources toggle */}
        {hasSources && (
          <div className="space-y-2">
            <button
              onClick={() => setShowSources((s) => !s)}
              className="flex items-center gap-1.5 text-xs text-brand-600 hover:text-brand-700 font-medium"
              aria-expanded={showSources}
            >
              <svg
                className={`h-3.5 w-3.5 transition-transform ${showSources ? 'rotate-90' : ''}`}
                fill="none" viewBox="0 0 24 24" stroke="currentColor"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
              {message.sources!.length} source{message.sources!.length > 1 ? 's' : ''}
            </button>

            {showSources && (
              <div className="space-y-2 animate-fade-in">
                {message.sources!.map((src, i) => (
                  <SourceCard key={i} source={src} index={i + 1} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
