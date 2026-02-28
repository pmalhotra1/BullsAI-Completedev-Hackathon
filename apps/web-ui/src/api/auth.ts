/**
 * Auth API — login, refresh, logout, profile
 */

import { api } from './client.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  roleId: string;
  storeId: string;
  permissions: string[];
  lastLoginAt?: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number; // seconds
}

export interface LoginResponse {
  user: UserProfile;
  tokens: AuthTokens;
}

export interface RefreshResponse {
  tokens: AuthTokens;
}

// ─── API calls ────────────────────────────────────────────────────────────────

export const authApi = {
  login: (email: string, password: string) =>
    api.post<LoginResponse>('/auth/login', { email, password }),

  refresh: (refreshToken: string) =>
    api.post<RefreshResponse>('/auth/refresh', { refreshToken }),

  logout: (refreshToken: string) =>
    api.post<void>('/auth/logout', { refreshToken }),

  me: () => api.get<UserProfile>('/auth/me'),
};
