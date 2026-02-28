/**
 * SafetyAlert — renders a banner based on safety level
 * Levels: blocked (red), escalate (orange), warn (yellow)
 */

import React from 'react';
import type { SafetyLevel } from '../../api/query.js';

const CONFIG: Record<
  Exclude<SafetyLevel, 'safe'>,
  { bg: string; border: string; text: string; icon: React.ReactNode; label: string }
> = {
  blocked: {
    bg: 'bg-red-50',
    border: 'border-red-200',
    text: 'text-red-800',
    label: 'Blocked',
    icon: (
      <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636"
        />
      </svg>
    ),
  },
  escalate: {
    bg: 'bg-orange-50',
    border: 'border-orange-200',
    text: 'text-orange-800',
    label: 'Escalated',
    icon: (
      <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
        />
      </svg>
    ),
  },
  warn: {
    bg: 'bg-yellow-50',
    border: 'border-yellow-200',
    text: 'text-yellow-800',
    label: 'Warning',
    icon: (
      <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
        />
      </svg>
    ),
  },
};

interface SafetyAlertProps {
  level: SafetyLevel;
  reason?: string;
  piiDetected?: boolean;
}

export function SafetyAlert({ level, reason, piiDetected }: SafetyAlertProps) {
  if (level === 'safe') return null;

  const cfg = CONFIG[level];

  return (
    <div
      role="alert"
      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${cfg.bg} ${cfg.border} ${cfg.text}`}
      data-testid={`safety-alert-${level}`}
    >
      {cfg.icon}
      <div className="space-y-0.5">
        <span className="font-semibold">{cfg.label}:</span>{' '}
        {reason ?? defaultReason(level)}
        {piiDetected && (
          <div className="text-xs opacity-80 mt-0.5">
            Personal information was detected and redacted from this response.
          </div>
        )}
      </div>
    </div>
  );
}

function defaultReason(level: Exclude<SafetyLevel, 'safe'>): string {
  switch (level) {
    case 'blocked':  return 'This query violates safety policy and cannot be answered.';
    case 'escalate': return 'This query has been flagged for manager review.';
    case 'warn':     return 'This response contains sensitive information — handle with care.';
  }
}
