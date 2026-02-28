/**
 * HistoryPage — paginated list of past conversations with delete capability
 */

import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { queryApi, type ConversationSummary } from '../api/query.js';

const PAGE_SIZE = 20;

function formatDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function ConversationRow({
  conv,
  onDelete,
  onClick,
}: {
  conv: ConversationSummary;
  onDelete: (id: string) => void;
  onClick: (id: string) => void;
}) {
  return (
    <div
      className="flex items-center justify-between px-4 py-3 hover:bg-slate-50 transition-colors cursor-pointer group rounded-lg"
      onClick={() => onClick(conv.sessionId)}
      data-testid="conversation-row"
    >
      <div className="min-w-0 flex-1">
        <div className="font-medium text-sm text-slate-900 truncate">
          {conv.title || conv.lastMessage || 'Untitled conversation'}
        </div>
        <div className="text-xs text-slate-500 mt-0.5">
          {formatDate(conv.updatedAt)} · {conv.messageCount} message{conv.messageCount !== 1 ? 's' : ''}
        </div>
      </div>

      <button
        onClick={(e) => {
          e.stopPropagation();
          onDelete(conv.sessionId);
        }}
        className="ml-3 opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-500 transition-all p-1 rounded"
        aria-label={`Delete conversation ${conv.sessionId}`}
        data-testid="delete-conv-btn"
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
            d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
          />
        </svg>
      </button>
    </div>
  );
}

export function HistoryPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [offset, setOffset] = useState(0);

  const { data, isLoading, error } = useQuery({
    queryKey: ['conversations', offset],
    queryFn: () => queryApi.listConversations(PAGE_SIZE, offset),
  });

  const deleteMutation = useMutation({
    mutationFn: (sessionId: string) => queryApi.deleteConversation(sessionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
    },
  });

  const totalPages = data ? Math.ceil(data.total / PAGE_SIZE) : 0;
  const currentPage = Math.floor(offset / PAGE_SIZE) + 1;

  return (
    <div className="max-w-3xl mx-auto px-4 py-8" data-testid="history-page">
      <h1 className="text-xl font-semibold text-slate-900 mb-6">Conversation History</h1>

      <div className="card overflow-hidden">
        {isLoading && (
          <div className="flex items-center justify-center py-12">
            <span className="h-5 w-5 rounded-full border-2 border-brand-500 border-t-transparent animate-spin" />
          </div>
        )}

        {error && (
          <div className="px-4 py-8 text-center text-sm text-red-600">
            Failed to load history. Please try again.
          </div>
        )}

        {data?.conversations.length === 0 && (
          <div className="px-4 py-12 text-center text-sm text-slate-500">
            No conversations yet. Start a new chat to begin!
          </div>
        )}

        {data?.conversations.map((conv) => (
          <ConversationRow
            key={conv.sessionId}
            conv={conv}
            onClick={(id) => navigate(`/chat/${id}`)}
            onDelete={(id) => deleteMutation.mutate(id)}
          />
        ))}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between mt-4">
          <button
            onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            disabled={offset === 0}
            className="btn-secondary text-xs"
          >
            ← Previous
          </button>
          <span className="text-xs text-slate-500">
            Page {currentPage} of {totalPages}
          </span>
          <button
            onClick={() => setOffset(offset + PAGE_SIZE)}
            disabled={currentPage >= totalPages}
            className="btn-secondary text-xs"
          >
            Next →
          </button>
        </div>
      )}
    </div>
  );
}
