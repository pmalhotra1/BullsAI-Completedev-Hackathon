/**
 * Admin API — users, roles, audit logs, analytics, safety escalations
 */

import { api } from './client.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  roleId: string;
  storeId: string;
  isActive: boolean;
  createdAt: string;
  lastLoginAt?: string;
}

export interface AuditLogEntry {
  id: string;
  userId: string;
  userEmail: string;
  action: string;
  resource: string;
  storeId: string;
  ipAddress?: string;
  timestamp: string;
  metadata?: Record<string, unknown>;
}

export interface SafetyEscalation {
  id: string;
  sessionId: string;
  userId: string;
  query: string;
  safetyAction: string;
  assignedTo?: string;
  status: 'open' | 'in_review' | 'resolved';
  createdAt: string;
  resolvedAt?: string;
  notes?: string;
}

export interface AnalyticsSummary {
  totalQueries: number;
  queryTrend: number;
  safetyBlockRate: number;
  avgLatencyMs: number;
  topAgents: { agent: string; count: number }[];
  queryVolume: { date: string; count: number }[];
}

// ─── API calls ────────────────────────────────────────────────────────────────

export const adminApi = {
  // Users
  listUsers: (params?: { storeId?: string; roleId?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (params?.storeId)  qs.set('storeId', params.storeId);
    if (params?.roleId)   qs.set('roleId', params.roleId);
    if (params?.limit)    qs.set('limit', String(params.limit));
    if (params?.offset)   qs.set('offset', String(params.offset));
    return api.get<{ users: AdminUser[]; total: number }>(`/admin/users?${qs}`);
  },

  getUser: (userId: string) =>
    api.get<AdminUser>(`/admin/users/${userId}`),

  updateUser: (userId: string, patch: Partial<Pick<AdminUser, 'roleId' | 'isActive' | 'displayName'>>) =>
    api.patch<AdminUser>(`/admin/users/${userId}`, patch),

  // Audit Logs
  listAuditLogs: (params?: { limit?: number; offset?: number; storeId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.limit)   qs.set('limit', String(params.limit));
    if (params?.offset)  qs.set('offset', String(params.offset));
    if (params?.storeId) qs.set('storeId', params.storeId);
    return api.get<{ logs: AuditLogEntry[]; total: number }>(`/audit/logs?${qs}`);
  },

  // Analytics
  getAnalytics: (storeId?: string, period = '7d') => {
    const qs = new URLSearchParams({ period });
    if (storeId) qs.set('storeId', storeId);
    return api.get<AnalyticsSummary>(`/analytics/store?${qs}`);
  },

  // Safety Escalations
  listEscalations: (status?: SafetyEscalation['status']) => {
    const qs = status ? `?status=${status}` : '';
    return api.get<{ escalations: SafetyEscalation[]; total: number }>(`/safety/escalations${qs}`);
  },

  resolveEscalation: (id: string, notes: string) =>
    api.post<SafetyEscalation>(`/safety/escalations/${id}/resolve`, { notes }),
};
