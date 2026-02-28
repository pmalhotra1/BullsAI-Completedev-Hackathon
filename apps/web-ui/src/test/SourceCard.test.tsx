/**
 * Unit tests — SourceCard component
 */

import React from 'react';
import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from './render.js';
import { SourceCard } from '../components/chat/SourceCard.js';
import type { SourceDocument } from '../api/query.js';

const source: SourceDocument = {
  title: 'Return Policy Manual',
  excerpt: 'All returns must be made within 30 days of purchase with receipt.',
  confidence: 0.87,
  category: 'Policy',
  url: 'https://saks.internal/docs/returns',
};

describe('SourceCard', () => {
  it('renders title and excerpt', () => {
    renderWithProviders(<SourceCard source={source} index={1} />);
    expect(screen.getByText('Return Policy Manual')).toBeInTheDocument();
    expect(screen.getByText(/within 30 days/)).toBeInTheDocument();
  });

  it('renders index number', () => {
    renderWithProviders(<SourceCard source={source} index={3} />);
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('shows confidence as percentage', () => {
    renderWithProviders(<SourceCard source={source} index={1} />);
    expect(screen.getByText('87%')).toBeInTheDocument();
  });

  it('renders category badge', () => {
    renderWithProviders(<SourceCard source={source} index={1} />);
    expect(screen.getByText('Policy')).toBeInTheDocument();
  });

  it('renders external link when url provided', () => {
    renderWithProviders(<SourceCard source={source} index={1} />);
    const link = screen.getByRole('link', { name: /view document/i });
    expect(link).toHaveAttribute('href', 'https://saks.internal/docs/returns');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('does not render link when url is missing', () => {
    const noUrl = { ...source, url: undefined };
    renderWithProviders(<SourceCard source={noUrl} index={1} />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
