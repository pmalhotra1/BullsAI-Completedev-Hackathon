/**
 * Unit tests — auth-store (Zustand)
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from '@testing-library/react';
import { useAuthStore, selectIsAuthenticated, selectHasPermission } from '../store/auth-store.js';

// Mock the authApi module
vi.mock('../api/auth.js', () => ({
  authApi: {
    login: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
    me: vi.fn(),
  },
}));

import { authApi } from '../api/auth.js';

const mockUser = {
  id: 'usr-1',
  email: 'associate@saks.test',
  displayName: 'Test Associate',
  roleId: 'associate',
  storeId: 'store-001',
  permissions: ['products:read', 'policies:read'],
};

const mockTokens = {
  accessToken: 'access-abc',
  refreshToken: 'refresh-xyz',
  expiresIn: 3600,
};

describe('useAuthStore — login', () => {
  beforeEach(() => {
    act(() => useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      expiresAt: null,
      isLoading: false,
      error: null,
    }));
    vi.clearAllMocks();
  });

  it('sets user and tokens on successful login', async () => {
    vi.mocked(authApi.login).mockResolvedValueOnce({ user: mockUser, tokens: mockTokens });
    await act(async () => {
      await useAuthStore.getState().login('associate@saks.test', 'pass');
    });
    const state = useAuthStore.getState();
    expect(state.user).toEqual(mockUser);
    expect(state.accessToken).toBe('access-abc');
    expect(state.isLoading).toBe(false);
    expect(state.error).toBeNull();
  });

  it('sets error on failed login', async () => {
    vi.mocked(authApi.login).mockRejectedValueOnce(new Error('Invalid credentials'));
    await expect(
      act(async () => { await useAuthStore.getState().login('bad@test.com', 'wrong'); }),
    ).rejects.toThrow();
    expect(useAuthStore.getState().error).toBe('Invalid credentials');
  });

  it('clears state on logout', async () => {
    act(() => useAuthStore.setState({ user: mockUser, accessToken: 'tok', refreshToken: 'ref', expiresAt: null }));
    vi.mocked(authApi.logout).mockResolvedValueOnce(undefined);
    await act(async () => { await useAuthStore.getState().logout(); });
    const state = useAuthStore.getState();
    expect(state.user).toBeNull();
    expect(state.accessToken).toBeNull();
  });
});

describe('selectIsAuthenticated', () => {
  it('returns true when token exists and not expired', () => {
    const state = { ...useAuthStore.getState(), accessToken: 'tok', user: mockUser, expiresAt: Date.now() + 60_000 };
    expect(selectIsAuthenticated(state as never)).toBe(true);
  });

  it('returns false when token is expired', () => {
    const state = { ...useAuthStore.getState(), accessToken: 'tok', user: mockUser, expiresAt: Date.now() - 1 };
    expect(selectIsAuthenticated(state as never)).toBe(false);
  });

  it('returns false when no accessToken', () => {
    const state = { ...useAuthStore.getState(), accessToken: null, user: mockUser };
    expect(selectIsAuthenticated(state as never)).toBe(false);
  });
});

describe('selectHasPermission', () => {
  it('returns true when user has permission', () => {
    const state = { ...useAuthStore.getState(), user: mockUser };
    expect(selectHasPermission('products:read')(state as never)).toBe(true);
  });

  it('returns false when user lacks permission', () => {
    const state = { ...useAuthStore.getState(), user: mockUser };
    expect(selectHasPermission('users:manage')(state as never)).toBe(false);
  });

  it('returns false when no user', () => {
    const state = { ...useAuthStore.getState(), user: null };
    expect(selectHasPermission('products:read')(state as never)).toBe(false);
  });
});
