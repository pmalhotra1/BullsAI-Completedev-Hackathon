/**
 * SourceCard — displays a single retrieved source document
 */

import React from 'react';
import type { SourceDocument } from '../../api/query.js';

interface SourceCardProps {
  source: SourceDocument;
  index: number;
}

export function SourceCard({ source, index }: SourceCardProps) {
  const pct = Math.round(source.confidence * 100);

  return (
    <div
      className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-sm"
      data-testid="source-card"
    >
      {/* Header row */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 text-xs font-semibold">
            {index}
          </span>
          <span className="font-medium text-slate-800 leading-snug">{source.title}</span>
        </div>

        {/* Confidence badge */}
        <span
          className={`shrink-0 badge text-xs ${
            pct >= 80
              ? 'bg-green-100 text-green-700'
              : pct >= 60
              ? 'bg-yellow-100 text-yellow-700'
              : 'bg-slate-100 text-slate-600'
          }`}
          title={`Confidence: ${pct}%`}
        >
          {pct}%
        </span>
      </div>

      {/* Excerpt */}
      <p className="text-slate-600 text-xs leading-relaxed line-clamp-3">{source.excerpt}</p>

      {/* Category + link */}
      <div className="flex items-center gap-3">
        {source.category && (
          <span className="badge bg-slate-100 text-slate-500 text-xs">{source.category}</span>
        )}
        {source.url && (
          <a
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-brand-600 hover:underline"
          >
            View document ↗
          </a>
        )}
      </div>
    </div>
  );
}
