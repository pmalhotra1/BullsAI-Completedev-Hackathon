/**
 * Sidebar — navigation links + conversation history list
 */

import React from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { queryApi } from '../../api/query.js';
import { useChatStore } from '../../store/chat-store.js';
import { useAuthStore, selectHasPermission } from '../../store/auth-store.js';

interface SidebarProps {
  isOpen: boolean;
  onClose?: () => void;
}

function NavItem({
  to,
  icon,
  label,
  end = false,
}: {
  to: string;
  icon: React.ReactNode;
  label: string;
  end?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
          isActive
            ? 'bg-brand-50 text-brand-700'
            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
        }`
      }
    >
      {icon}
      {label}
    </NavLink>
  );
}

export function Sidebar({ isOpen, onClose }: SidebarProps) {
  const navigate = useNavigate();
  const { startNewSession } = useChatStore();
  const canViewAdmin = useAuthStore(selectHasPermission('users:manage'));
  const canViewAudit = useAuthStore(selectHasPermission('audit:read'));

  const { data } = useQuery({
    queryKey: ['conversations'],
    queryFn: () => queryApi.listConversations(10),
    staleTime: 30_000,
  });

  function handleNewChat() {
    startNewSession();
    navigate('/chat');
    onClose?.();
  }

  return (
    <>
      {/* Mobile overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/30 z-20 lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        className={`
          fixed top-14 bottom-0 left-0 z-30 w-64 bg-white border-r border-slate-200
          flex flex-col transition-transform duration-200
          lg:static lg:translate-x-0 lg:z-auto
          ${isOpen ? 'translate-x-0' : '-translate-x-full'}
        `}
        data-testid="sidebar"
      >
        {/* New Chat button */}
        <div className="p-3 border-b border-slate-100">
          <button
            onClick={handleNewChat}
            className="btn-primary w-full gap-2"
            data-testid="new-chat-btn"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            New Chat
          </button>
        </div>

        {/* Navigation */}
        <nav className="p-3 space-y-1">
          <NavItem
            to="/chat"
            end
            label="Chat"
            icon={
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"
                />
              </svg>
            }
          />
          <NavItem
            to="/history"
            label="History"
            icon={
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
            }
          />
          <NavItem
            to="/catalog"
            label="Catalog"
            icon={
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"
                />
              </svg>
            }
          />
          <NavItem
            to="/flow"
            label="Agent Flow"
            icon={
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M13 10V3L4 14h7v7l9-11h-7z"
                />
              </svg>
            }
          />
          {(canViewAdmin || canViewAudit) && (
            <NavItem
              to="/admin"
              label="Admin"
              icon={
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                  />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              }
            />
          )}
        </nav>

        {/* Recent conversations */}
        {data?.conversations && data.conversations.length > 0 && (
          <div className="px-3 pb-3 flex-1 overflow-y-auto">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider px-1 mb-2">Recent</p>
            <div className="space-y-0.5">
              {data.conversations.map((conv) => (
                <button
                  key={conv.sessionId}
                  onClick={() => {
                    navigate(`/chat/${conv.sessionId}`);
                    onClose?.();
                  }}
                  className="w-full text-left px-2 py-1.5 rounded-lg text-xs text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors truncate"
                >
                  {conv.title || conv.lastMessage || conv.sessionId.slice(0, 8)}
                </button>
              ))}
            </div>
          </div>
        )}
      </aside>
    </>
  );
}
