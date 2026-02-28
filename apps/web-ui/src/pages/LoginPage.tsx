/**
 * LoginPage — public page shown to unauthenticated users
 */

import React from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuthStore, selectIsAuthenticated } from '../store/auth-store.js';
import { LoginForm } from '../components/auth/LoginForm.js';

const DEMO_USERS = [
  {
    label: 'System Admin',
    color: 'bg-purple-50 border-purple-200 text-purple-700 hover:bg-purple-100',
    dot: 'bg-purple-500',
    user: {
      id: 'demo-admin',
      email: 'admin@saks.demo',
      displayName: 'Demo Admin',
      roleId: 'system_admin',
      storeId: 'store-001',
      permissions: ['products:read', 'policies:read', 'users:read', 'users:manage', 'audit:read'],
    },
  },
  {
    label: 'Dept. Manager',
    color: 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100',
    dot: 'bg-blue-500',
    user: {
      id: 'demo-manager',
      email: 'manager@saks.demo',
      displayName: 'Demo Manager',
      roleId: 'department_manager',
      storeId: 'store-001',
      permissions: ['products:read', 'policies:read', 'audit:read'],
    },
  },
  {
    label: 'Associate',
    color: 'bg-green-50 border-green-200 text-green-700 hover:bg-green-100',
    dot: 'bg-green-500',
    user: {
      id: 'demo-associate',
      email: 'associate@saks.demo',
      displayName: 'Demo Associate',
      roleId: 'associate',
      storeId: 'store-001',
      permissions: ['products:read', 'policies:read'],
    },
  },
];

export function LoginPage() {
  const isAuthenticated = useAuthStore(selectIsAuthenticated);
  const navigate = useNavigate();

  // Already authenticated → go to chat
  if (isAuthenticated) {
    return <Navigate to="/chat" replace />;
  }

  function bypassAsRole(demo: (typeof DEMO_USERS)[number]) {
    useAuthStore.setState({
      user: demo.user,
      accessToken: 'demo-access-token',
      refreshToken: 'demo-refresh-token',
      expiresAt: Date.now() + 8 * 3600 * 1000, // 8 hours
      isLoading: false,
      error: null,
    });
    useAuthStore.getState().hydrate();
    navigate('/chat', { replace: true });
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-brand-900 to-brand-700 flex items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-4">
        {/* Card */}
        <div className="card p-8">
          {/* Logo */}
          <div className="flex justify-center mb-6">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-brand-700 flex items-center justify-center shadow">
                <span className="text-white text-lg font-bold">B</span>
              </div>
              <div>
                <div className="font-bold text-slate-900 leading-tight">Bull's AI</div>
                <div className="text-xs text-slate-500">Knowledge System</div>
              </div>
            </div>
          </div>

          <h1 className="text-xl font-semibold text-slate-900 text-center mb-6">
            Sign in to your account
          </h1>

          <LoginForm />
        </div>

        {/* Demo bypass panel */}
        <div className="card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <span className="h-px flex-1 bg-slate-200" />
            <span className="text-xs font-medium text-slate-400 uppercase tracking-wider">Demo / UI Testing</span>
            <span className="h-px flex-1 bg-slate-200" />
          </div>
          <p className="text-xs text-slate-500 text-center">
            No backend required — enter as a demo role instantly
          </p>
          <div className="grid grid-cols-3 gap-2">
            {DEMO_USERS.map((demo) => (
              <button
                key={demo.label}
                onClick={() => bypassAsRole(demo)}
                className={`flex flex-col items-center gap-1.5 rounded-lg border px-2 py-2.5 text-xs font-medium transition-colors ${demo.color}`}
                data-testid={`demo-${demo.user.roleId}`}
              >
                <span className={`h-2 w-2 rounded-full ${demo.dot}`} />
                {demo.label}
              </button>
            ))}
          </div>
        </div>

        <p className="text-center text-xs text-brand-200">
          For authorised Bull's AI associates only.
        </p>
      </div>
    </div>
  );
}
