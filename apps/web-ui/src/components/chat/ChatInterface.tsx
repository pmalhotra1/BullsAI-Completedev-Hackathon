/**
 * ChatInterface — main chat area: message list + query input
 */

import React, { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useChatStore, selectLastMessage } from '../../store/chat-store.js';
import { useAuthStore } from '../../store/auth-store.js';
import { MessageBubble } from './MessageBubble.js';
import { QueryInput } from './QueryInput.js';

// ─── Mini pipeline strip shown after each assistant response ─────────────────

const PIPELINE_STEPS = [
  { label: 'Safety',      color: 'bg-yellow-400',  type: 'safety' },
  { label: 'Coordinator', color: 'bg-purple-400',  type: 'orchestrator' },
  { label: 'Router',      color: 'bg-indigo-400',  type: 'router' },
  { label: 'Agent',       color: 'bg-blue-400',    type: 'agent' },
  { label: 'RAG',         color: 'bg-teal-400',    type: 'retrieval' },
  { label: 'LLM',         color: 'bg-emerald-400', type: 'llm' },
  { label: 'Validate',    color: 'bg-yellow-400',  type: 'safety' },
];

function MiniFlowStrip({ agentType, latencyMs }: { agentType: string; latencyMs?: number }) {
  return (
    <div className="flex items-center gap-2 px-1 py-1.5 flex-wrap" data-testid="mini-flow-strip">
      {PIPELINE_STEPS.map((step, i) => (
        <React.Fragment key={step.label}>
          <div className="flex flex-col items-center gap-0.5">
            <div className={`h-1.5 w-6 rounded-full ${step.type === 'agent' ? 'bg-blue-400 ring-1 ring-offset-1 ring-blue-300' : step.color} opacity-80`} />
            <span className="text-[9px] text-slate-400 leading-none">{step.type === 'agent' ? agentType : step.label}</span>
          </div>
          {i < PIPELINE_STEPS.length - 1 && (
            <div className="h-px w-2 bg-slate-200 mb-2 shrink-0" />
          )}
        </React.Fragment>
      ))}
      <div className="ml-auto flex items-center gap-2">
        {latencyMs && (
          <span className="text-[10px] text-slate-400">{latencyMs}ms</span>
        )}
        <Link
          to="/flow"
          className="text-[10px] text-brand-500 hover:text-brand-700 hover:underline whitespace-nowrap"
        >
          View full flow →
        </Link>
      </div>
    </div>
  );
}

interface ChatInterfaceProps {
  sessionId?: string;
}

const SUGGESTED_QUERIES = [
  'What are the return policy guidelines for luxury handbags?',
  'How do I process a price adjustment request?',
  'What training modules are required for new associates?',
  'What is the current inventory status for our top sellers?',
];

export function ChatInterface({ sessionId: initialSessionId }: ChatInterfaceProps) {
  const { messages, isLoading, error, sendMessage, loadSession, startNewSession, clearError } = useChatStore();
  const lastMsg = useChatStore(selectLastMessage);
  const { user } = useAuthStore();
  const lastAssistant = lastMsg?.role === 'assistant' ? lastMsg : null;
  const bottomRef = useRef<HTMLDivElement>(null);
  const hasLoaded = useRef(false);

  // Load session from URL param if provided
  useEffect(() => {
    if (initialSessionId && !hasLoaded.current) {
      hasLoaded.current = true;
      loadSession(initialSessionId);
    } else if (!initialSessionId && !hasLoaded.current) {
      hasLoaded.current = true;
      startNewSession();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSessionId]);

  // Scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  function handleSend(text: string) {
    clearError();
    sendMessage(text, user?.storeId);
  }

  const isEmpty = messages.length === 0 && !isLoading;

  return (
    <div className="flex flex-col h-full">
      {/* Message list */}
      <div className="flex-1 overflow-y-auto px-4 py-6 space-y-4">
        {isEmpty && (
          <div className="flex flex-col items-center justify-center h-full gap-6 text-center py-12">
            <div className="h-14 w-14 rounded-2xl bg-brand-50 border border-brand-100 flex items-center justify-center">
              <svg className="h-7 w-7 text-brand-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"
                />
              </svg>
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Bull's AI Knowledge Assistant</h2>
              <p className="text-sm text-slate-500 mt-1">
                Ask me anything about products, policies, training, or inventory.
              </p>
            </div>

            {/* Suggested queries */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-xl">
              {SUGGESTED_QUERIES.map((q) => (
                <button
                  key={q}
                  onClick={() => handleSend(q)}
                  className="text-left px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-600
                             hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700
                             transition-colors shadow-sm"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <MessageBubble key={msg.id} message={msg} />
        ))}

        {/* Loading indicator */}
        {isLoading && (
          <div className="flex items-start gap-3" data-testid="loading-indicator">
            <div className="shrink-0 h-7 w-7 rounded-full bg-brand-100 border border-brand-200 flex items-center justify-center">
              <span className="h-3 w-3 rounded-full border-2 border-brand-500 border-t-transparent animate-spin" />
            </div>
            <div className="flex items-center gap-1 mt-2">
              <span className="h-2 w-2 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.3s]" />
              <span className="h-2 w-2 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.15s]" />
              <span className="h-2 w-2 rounded-full bg-slate-400 animate-bounce" />
            </div>
          </div>
        )}

        {/* Error banner */}
        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center justify-between"
          >
            <span>{error}</span>
            <button onClick={clearError} className="text-red-500 hover:text-red-700 text-xs font-medium">
              Dismiss
            </button>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Mini pipeline strip — shown after last assistant response */}
      {lastAssistant && !isLoading && (
        <div className="border-t border-slate-100 bg-slate-50 px-4">
          <MiniFlowStrip
            agentType={lastAssistant.agentType ?? 'fallback'}
            latencyMs={undefined}
          />
        </div>
      )}

      {/* Input area */}
      <QueryInput onSend={handleSend} disabled={isLoading} />
    </div>
  );
}
