/**
 * Application Header — logo, store context badge, user menu
 */

import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/auth-store.js';

const ROLE_LABELS: Record<string, string> = {
  trainee: 'Trainee',
  associate: 'Associate',
  senior_associate: 'Senior Associate',
  department_manager: 'Dept. Manager',
  store_manager: 'Store Manager',
  regional_manager: 'Regional Manager',
  system_admin: 'System Admin',
};

interface HeaderProps {
  onMenuToggle?: () => void;
}

export function Header({ onMenuToggle }: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const { user, logout } = useAuthStore();

  // Close menu on outside click
  useEffect(() => {
    function handler(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  async function handleLogout() {
    setMenuOpen(false);
    await logout();
    navigate('/login', { replace: true });
  }

  const roleLabel = user ? (ROLE_LABELS[user.roleId] ?? user.roleId) : '';
  const initials = user
    ? user.displayName.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()
    : '?';

  return (
    <header className="h-14 border-b border-slate-200 bg-white px-4 flex items-center justify-between shrink-0 z-20">
      {/* Left: hamburger + logo */}
      <div className="flex items-center gap-3">
        {onMenuToggle && (
          <button
            onClick={onMenuToggle}
            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 lg:hidden"
            aria-label="Toggle sidebar"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
        )}

        <div className="flex items-center gap-2">
          {/* Brand logo */}
          <div className="h-7 w-7 rounded-md bg-brand-700 flex items-center justify-center">
            <span className="text-white text-xs font-bold tracking-tight">B</span>
          </div>
          <span className="font-semibold text-slate-900 text-sm hidden sm:block">
            Bull's AI
          </span>
        </div>
      </div>

      {/* Right: store badge + user menu */}
      <div className="flex items-center gap-3">
        {user?.storeId && (
          <span className="badge bg-slate-100 text-slate-600 hidden sm:inline-flex">
            Store: {user.storeId}
          </span>
        )}

        <div className="relative" ref={menuRef}>
          <button
            onClick={() => setMenuOpen((o) => !o)}
            className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-100 transition-colors"
            data-testid="user-menu-trigger"
            aria-haspopup="true"
            aria-expanded={menuOpen}
          >
            <div className="h-7 w-7 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center text-xs font-semibold">
              {initials}
            </div>
            <div className="text-left hidden sm:block">
              <div className="text-xs font-medium text-slate-900 leading-tight">{user?.displayName}</div>
              <div className="text-xs text-slate-500 leading-tight">{roleLabel}</div>
            </div>
          </button>

          {/* Dropdown */}
          {menuOpen && (
            <div
              className="absolute right-0 mt-1 w-48 rounded-xl border border-slate-200 bg-white shadow-lg py-1 animate-fade-in z-50"
              role="menu"
            >
              <div className="px-3 py-2 border-b border-slate-100">
                <div className="text-xs font-semibold text-slate-900">{user?.displayName}</div>
                <div className="text-xs text-slate-500">{user?.email}</div>
              </div>
              <button
                onClick={handleLogout}
                className="w-full text-left px-3 py-2 text-sm text-red-600 hover:bg-red-50 transition-colors"
                role="menuitem"
                data-testid="logout-btn"
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
