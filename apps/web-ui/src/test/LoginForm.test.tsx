/**
 * Unit tests — LoginForm component
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithProviders } from './render.js';
import { LoginForm } from '../components/auth/LoginForm.js';

// ── Mock auth store ─────────────────────────────────────────────────────────

const mockLogin = vi.fn();
const mockClearError = vi.fn();

vi.mock('../store/auth-store.js', () => ({
  useAuthStore: () => ({
    login: mockLogin,
    isLoading: false,
    error: null,
    clearError: mockClearError,
  }),
}));

describe('LoginForm', () => {
  beforeEach(() => {
    mockLogin.mockReset();
    mockClearError.mockReset();
  });

  it('renders email, password fields and submit button', () => {
    renderWithProviders(<LoginForm />);
    expect(screen.getByTestId('email-input')).toBeInTheDocument();
    expect(screen.getByTestId('password-input')).toBeInTheDocument();
    expect(screen.getByTestId('login-submit')).toBeInTheDocument();
  });

  it('submit button is disabled when fields are empty', () => {
    renderWithProviders(<LoginForm />);
    expect(screen.getByTestId('login-submit')).toBeDisabled();
  });

  it('enables submit when both fields are filled', () => {
    renderWithProviders(<LoginForm />);
    fireEvent.change(screen.getByTestId('email-input'), { target: { value: 'a@b.com' } });
    fireEvent.change(screen.getByTestId('password-input'), { target: { value: 'pass123' } });
    expect(screen.getByTestId('login-submit')).not.toBeDisabled();
  });

  it('calls login with email and password on submit', async () => {
    mockLogin.mockResolvedValueOnce(undefined);
    renderWithProviders(<LoginForm />);
    fireEvent.change(screen.getByTestId('email-input'), { target: { value: 'user@saks.com' } });
    fireEvent.change(screen.getByTestId('password-input'), { target: { value: 'Secret1!' } });
    fireEvent.submit(screen.getByRole('form', { hidden: true }));
    await waitFor(() => expect(mockLogin).toHaveBeenCalledWith('user@saks.com', 'Secret1!'));
  });

  it('calls onSuccess callback after successful login', async () => {
    mockLogin.mockResolvedValueOnce(undefined);
    const onSuccess = vi.fn();
    renderWithProviders(<LoginForm onSuccess={onSuccess} />);
    fireEvent.change(screen.getByTestId('email-input'), { target: { value: 'a@b.com' } });
    fireEvent.change(screen.getByTestId('password-input'), { target: { value: 'pass' } });
    fireEvent.submit(screen.getByRole('form', { hidden: true }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
  });
});

describe('LoginForm — error state', () => {
  it('displays error message from store', () => {
    vi.mocked(vi.importMock('../store/auth-store.js')).useAuthStore = () => ({
      login: mockLogin,
      isLoading: false,
      error: 'Invalid credentials',
      clearError: mockClearError,
    });
    renderWithProviders(<LoginForm />);
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid credentials');
  });
});
