/**
 * AdminPage — tabbed dashboard: Users, Audit Logs, Analytics, Safety Escalations
 * Requires department_manager+ permissions.
 */

import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { adminApi, type AdminUser, type AuditLogEntry, type SafetyEscalation } from '../api/admin.js';
import { useAuthStore, selectHasPermission } from '../store/auth-store.js';

// ─── Permission guard ─────────────────────────────────────────────────────────

function useCanAccess() {
  return useAuthStore(selectHasPermission('users:read')) ||
    useAuthStore(selectHasPermission('audit:read'));
}

// ─── Sub-panels ───────────────────────────────────────────────────────────────

function UsersPanel() {
  const { data, isLoading } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => adminApi.listUsers({ limit: 50 }),
  });

  if (isLoading) return <Spinner />;

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="bg-slate-50 text-slate-600 text-xs uppercase tracking-wider">
              <th className="text-left px-4 py-2">Name</th>
              <th className="text-left px-4 py-2">Email</th>
              <th className="text-left px-4 py-2">Role</th>
              <th className="text-left px-4 py-2">Store</th>
              <th className="text-left px-4 py-2">Status</th>
              <th className="text-left px-4 py-2">Last Login</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data?.users.map((u: AdminUser) => (
              <tr key={u.id} className="hover:bg-slate-50">
                <td className="px-4 py-2 font-medium text-slate-900">{u.displayName}</td>
                <td className="px-4 py-2 text-slate-600">{u.email}</td>
                <td className="px-4 py-2">
                  <span className="badge bg-brand-50 text-brand-700">{u.roleId}</span>
                </td>
                <td className="px-4 py-2 text-slate-600">{u.storeId}</td>
                <td className="px-4 py-2">
                  <span className={`badge ${u.isActive ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                    {u.isActive ? 'Active' : 'Inactive'}
                  </span>
                </td>
                <td className="px-4 py-2 text-slate-500 text-xs">
                  {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString() : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">{data?.total ?? 0} total users</p>
    </div>
  );
}

function AuditPanel() {
  const { data, isLoading } = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => adminApi.listAuditLogs({ limit: 50 }),
  });

  if (isLoading) return <Spinner />;

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="bg-slate-50 text-slate-600 text-xs uppercase tracking-wider">
            <th className="text-left px-4 py-2">Time</th>
            <th className="text-left px-4 py-2">User</th>
            <th className="text-left px-4 py-2">Action</th>
            <th className="text-left px-4 py-2">Resource</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {data?.logs.map((log: AuditLogEntry) => (
            <tr key={log.id} className="hover:bg-slate-50">
              <td className="px-4 py-2 text-xs text-slate-500 whitespace-nowrap">
                {new Date(log.timestamp).toLocaleString()}
              </td>
              <td className="px-4 py-2 text-slate-700">{log.userEmail}</td>
              <td className="px-4 py-2">
                <span className="badge bg-slate-100 text-slate-600">{log.action}</span>
              </td>
              <td className="px-4 py-2 text-slate-600 font-mono text-xs">{log.resource}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AnalyticsPanel() {
  const { data, isLoading } = useQuery({
    queryKey: ['analytics'],
    queryFn: () => adminApi.getAnalytics(undefined, '7d'),
  });

  if (isLoading) return <Spinner />;
  if (!data) return null;

  const metrics = [
    { label: 'Total Queries (7d)', value: data.totalQueries.toLocaleString() },
    { label: 'Safety Block Rate', value: `${(data.safetyBlockRate * 100).toFixed(1)}%` },
    { label: 'Avg Latency', value: `${data.avgLatencyMs}ms` },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {metrics.map((m) => (
          <div key={m.label} className="card p-4">
            <div className="text-2xl font-bold text-brand-700">{m.value}</div>
            <div className="text-xs text-slate-500 mt-1">{m.label}</div>
          </div>
        ))}
      </div>

      <div>
        <h3 className="text-sm font-medium text-slate-700 mb-2">Top Agents</h3>
        <div className="space-y-2">
          {data.topAgents.map((a) => (
            <div key={a.agent} className="flex items-center gap-3">
              <span className="text-xs w-28 text-slate-600 capitalize">{a.agent}</span>
              <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-brand-500 rounded-full"
                  style={{ width: `${(a.count / data.totalQueries) * 100}%` }}
                />
              </div>
              <span className="text-xs text-slate-500 w-10 text-right">{a.count}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function EscalationsPanel() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['escalations'],
    queryFn: () => adminApi.listEscalations('open'),
  });

  const resolveMutation = useMutation({
    mutationFn: ({ id, notes }: { id: string; notes: string }) =>
      adminApi.resolveEscalation(id, notes),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['escalations'] }),
  });

  if (isLoading) return <Spinner />;

  return (
    <div className="space-y-3">
      {data?.escalations.length === 0 && (
        <p className="text-sm text-slate-500 py-4 text-center">No open escalations.</p>
      )}
      {data?.escalations.map((esc: SafetyEscalation) => (
        <div key={esc.id} className="card p-4 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-slate-900">Session {esc.sessionId.slice(0, 8)}</p>
              <p className="text-xs text-slate-500">{new Date(esc.createdAt).toLocaleString()}</p>
            </div>
            <span className="badge bg-orange-100 text-orange-700 shrink-0">{esc.safetyAction}</span>
          </div>
          <p className="text-sm text-slate-700 italic">"{esc.query}"</p>
          <button
            onClick={() => resolveMutation.mutate({ id: esc.id, notes: 'Resolved via admin panel' })}
            disabled={resolveMutation.isPending}
            className="btn-secondary text-xs"
          >
            {resolveMutation.isPending ? 'Resolving…' : 'Resolve'}
          </button>
        </div>
      ))}
    </div>
  );
}

// ─── Spinner ──────────────────────────────────────────────────────────────────

function Spinner() {
  return (
    <div className="flex justify-center py-12">
      <span className="h-6 w-6 rounded-full border-2 border-brand-500 border-t-transparent animate-spin" />
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

const TABS = [
  { id: 'users',        label: 'Users',       panel: UsersPanel },
  { id: 'audit',        label: 'Audit Logs',  panel: AuditPanel },
  { id: 'analytics',    label: 'Analytics',   panel: AnalyticsPanel },
  { id: 'escalations',  label: 'Escalations', panel: EscalationsPanel },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function AdminPage() {
  const [activeTab, setActiveTab] = useState<TabId>('users');
  const canAccess = useCanAccess();

  if (!canAccess) return <Navigate to="/chat" replace />;

  const { panel: ActivePanel } = TABS.find((t) => t.id === activeTab)!;

  return (
    <div className="max-w-5xl mx-auto px-4 py-8" data-testid="admin-page">
      <h1 className="text-xl font-semibold text-slate-900 mb-6">Administration</h1>

      {/* Tab bar */}
      <div className="flex gap-1 border-b border-slate-200 mb-6 overflow-x-auto">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap -mb-px ${
              activeTab === tab.id
                ? 'border-brand-600 text-brand-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
            data-testid={`tab-${tab.id}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Active panel */}
      <ActivePanel />
    </div>
  );
}
