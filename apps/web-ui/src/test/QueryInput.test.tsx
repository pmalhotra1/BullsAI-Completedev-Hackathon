/**
 * Unit tests — QueryInput component
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { renderWithProviders } from './render.js';
import { QueryInput } from '../components/chat/QueryInput.js';

describe('QueryInput', () => {
  it('renders textarea and send button', () => {
    renderWithProviders(<QueryInput onSend={vi.fn()} />);
    expect(screen.getByTestId('query-input')).toBeInTheDocument();
    expect(screen.getByTestId('send-btn')).toBeInTheDocument();
  });

  it('send button is disabled when textarea is empty', () => {
    renderWithProviders(<QueryInput onSend={vi.fn()} />);
    expect(screen.getByTestId('send-btn')).toBeDisabled();
  });

  it('send button is disabled when disabled prop is true', () => {
    renderWithProviders(<QueryInput onSend={vi.fn()} disabled />);
    const ta = screen.getByTestId('query-input');
    fireEvent.change(ta, { target: { value: 'Hello' } });
    expect(screen.getByTestId('send-btn')).toBeDisabled();
  });

  it('calls onSend with text when button clicked', () => {
    const onSend = vi.fn();
    renderWithProviders(<QueryInput onSend={onSend} />);
    const ta = screen.getByTestId('query-input');
    fireEvent.change(ta, { target: { value: 'What is the return policy?' } });
    fireEvent.click(screen.getByTestId('send-btn'));
    expect(onSend).toHaveBeenCalledWith('What is the return policy?');
  });

  it('calls onSend on Enter key (without Shift)', () => {
    const onSend = vi.fn();
    renderWithProviders(<QueryInput onSend={onSend} />);
    const ta = screen.getByTestId('query-input');
    fireEvent.change(ta, { target: { value: 'Hello' } });
    fireEvent.keyDown(ta, { key: 'Enter', shiftKey: false });
    expect(onSend).toHaveBeenCalledWith('Hello');
  });

  it('does NOT call onSend on Shift+Enter', () => {
    const onSend = vi.fn();
    renderWithProviders(<QueryInput onSend={onSend} />);
    const ta = screen.getByTestId('query-input');
    fireEvent.change(ta, { target: { value: 'Hello' } });
    fireEvent.keyDown(ta, { key: 'Enter', shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('clears input after send', () => {
    const onSend = vi.fn();
    renderWithProviders(<QueryInput onSend={onSend} />);
    const ta = screen.getByTestId('query-input') as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: 'Hello world' } });
    fireEvent.click(screen.getByTestId('send-btn'));
    expect(ta.value).toBe('');
  });

  it('trims whitespace before calling onSend', () => {
    const onSend = vi.fn();
    renderWithProviders(<QueryInput onSend={onSend} />);
    const ta = screen.getByTestId('query-input');
    fireEvent.change(ta, { target: { value: '  spaces  ' } });
    fireEvent.click(screen.getByTestId('send-btn'));
    expect(onSend).toHaveBeenCalledWith('spaces');
  });
});
