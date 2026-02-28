/**
 * Unit tests — SafetyAlert component
 */

import React from 'react';
import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from './render.js';
import { SafetyAlert } from '../components/chat/SafetyAlert.js';

describe('SafetyAlert', () => {
  it('renders nothing for safe level', () => {
    const { container } = renderWithProviders(<SafetyAlert level="safe" />);
    expect(container.firstChild).toBeNull();
  });

  it('renders blocked alert with correct role and test id', () => {
    renderWithProviders(<SafetyAlert level="blocked" reason="Injection attempt detected" />);
    const alert = screen.getByRole('alert');
    expect(alert).toBeInTheDocument();
    expect(alert).toHaveTextContent('Blocked');
    expect(alert).toHaveTextContent('Injection attempt detected');
    expect(screen.getByTestId('safety-alert-blocked')).toBeInTheDocument();
  });

  it('renders escalate alert', () => {
    renderWithProviders(<SafetyAlert level="escalate" />);
    expect(screen.getByTestId('safety-alert-escalate')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Escalated');
  });

  it('renders warn alert', () => {
    renderWithProviders(<SafetyAlert level="warn" />);
    expect(screen.getByTestId('safety-alert-warn')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Warning');
  });

  it('shows PII notice when piiDetected is true', () => {
    renderWithProviders(<SafetyAlert level="warn" piiDetected />);
    expect(screen.getByRole('alert')).toHaveTextContent('Personal information was detected');
  });

  it('does not show PII notice when piiDetected is false', () => {
    renderWithProviders(<SafetyAlert level="warn" piiDetected={false} />);
    expect(screen.getByRole('alert')).not.toHaveTextContent('Personal information');
  });
});
