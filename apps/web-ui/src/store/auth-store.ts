/**
 * Auth Zustand Store
 *
 * Manages JWT access/refresh tokens, user profile, and expiry.
 * Persists tokens to sessionStorage (not localStorage) for tab-scoped sessions.
 * Wires itself into the API client on hydration.
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { authApi, type UserProfile, type AuthTokens } from '../api/auth.js';
import { configureClient } from '../api/client.js';

// ─── State Shape ──────────────────────────────────────────────────────────────

interface AuthState {
  user: UserProfile | null;
  accessToken: string | null;
  refreshToken: string | null;
  expiresAt: number | null; // unix ms
  isLoading: boolean;
  error: string | null;
}

interface AuthActions {
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshAccessToken: () => Promise<string | null>;
  clearError: () => void;
  /** Called on app boot — re-wires the API client after hydration */
  hydrate: () => void;
}

type AuthStore = AuthState & AuthActions;

// ─── Store ────────────────────────────────────────────────────────────────────

export const useAuthStore = create<AuthStore>()(
  persist(
    (set, get) => ({
      // ── Initial state ──────────────────────────────────────────────────────
      user: null,
      accessToken: null,
      refreshToken: null,
      expiresAt: null,
      isLoading: false,
      error: null,

      // ── Actions ────────────────────────────────────────────────────────────

      login: async (email, password) => {
        set({ isLoading: true, error: null });
        try {
          const { user, tokens } = await authApi.login(email, password);
          const expiresAt = Date.now() + tokens.expiresIn * 1000;
          set({ user, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt, isLoading: false });
          get().hydrate();
        } catch (err) {
          set({ isLoading: false, error: (err as Error).message });
          throw err;
        }
      },

      logout: async () => {
        const { refreshToken } = get();
        set({ user: null, accessToken: null, refreshToken: null, expiresAt: null });
        if (refreshToken) {
          try { await authApi.logout(refreshToken); } catch { /* best-effort */ }
        }
      },

      refreshAccessToken: async () => {
        const { refreshToken } = get();
        if (!refreshToken) return null;
        try {
          const { tokens } = await authApi.refresh(refreshToken);
          const expiresAt = Date.now() + tokens.expiresIn * 1000;
          set({ accessToken: tokens.accessToken, expiresAt });
          return tokens.accessToken;
        } catch {
          // Refresh failed — force logout
          set({ user: null, accessToken: null, refreshToken: null, expiresAt: null });
          return null;
        }
      },

      clearError: () => set({ error: null }),

      hydrate: () => {
        configureClient({
          getToken: () => get().accessToken,
          refreshToken: () => get().refreshAccessToken(),
        });
      },
    }),
    {
      name: 'saks-auth',
      storage: createJSONStorage(() => sessionStorage),
      partialize: (state) => ({
        user: state.user,
        accessToken: state.accessToken,
        refreshToken: state.refreshToken,
        expiresAt: state.expiresAt,
      }),
      onRehydrateStorage: () => (state) => {
        // Re-wire API client after hydration from sessionStorage
        state?.hydrate();
      },
    },
  ),
);

// ─── Selectors ────────────────────────────────────────────────────────────────

export const selectIsAuthenticated = (s: AuthStore) =>
  !!s.accessToken && !!s.user && (s.expiresAt === null || s.expiresAt > Date.now());

export const selectHasPermission = (permission: string) => (s: AuthStore) =>
  s.user?.permissions.includes(permission) ?? false;

export const selectCurrentRole = (s: AuthStore) => s.user?.roleId ?? null;
