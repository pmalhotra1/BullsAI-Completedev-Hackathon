/**
 * FlowPage — visual call-flow explorer for multi-agent pipelines.
 *
 * Two tabs:
 *   Chat Request  — 9-step pipeline: input → safety → coordinator → router → agent → RAG → LLM → safety → output
 *   Catalog       — 6-step pipeline: request → auth → service → search → db → response
 *
 * Controls: agent selector, replay button, total time badge, pipeline legend.
 */

import React, { useState, useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client.js';
import { AgentFlowDiagram, type TraceData } from '../components/flow/AgentFlowDiagram.js';

// ─── Types ────────────────────────────────────────────────────────────────────

type Tab = 'chat' | 'catalog';

const AGENTS = [
  { id: 'policy',    label: 'Policy Agent',    desc: 'Store policies, returns, compliance' },
  { id: 'product',   label: 'Product Agent',   desc: 'SKUs, pricing, availability' },
  { id: 'training',  label: 'Training Agent',  desc: 'Onboarding modules, certifications' },
  { id: 'inventory', label: 'Inventory Agent', desc: 'Stock levels, replenishment' },
  { id: 'fallback',  label: 'Fallback Agent',  desc: 'General / unclassified queries' },
];

const LEGEND = [
  { type: 'input',        label: 'Input / Output', color: 'bg-brand-400' },
  { type: 'safety',       label: 'Safety Layer',   color: 'bg-yellow-400' },
  { type: 'orchestrator', label: 'Orchestrator',   color: 'bg-purple-400' },
  { type: 'router',       label: 'Router',         color: 'bg-indigo-400' },
  { type: 'agent',        label: 'Agent',          color: 'bg-blue-400' },
  { type: 'retrieval',    label: 'RAG Retrieval',  color: 'bg-teal-400' },
  { type: 'llm',          label: 'LLM',            color: 'bg-emerald-400' },
];

// ─── Sub-components ───────────────────────────────────────────────────────────

function Legend() {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
      {LEGEND.map((l) => (
        <div key={l.type} className="flex items-center gap-1.5">
          <span className={`h-2.5 w-2.5 rounded-full ${l.color}`} />
          <span className="text-xs text-slate-500">{l.label}</span>
        </div>
      ))}
    </div>
  );
}

function TimingBar({ spans }: { spans: TraceData['spans'] }) {
  const total = Math.max(...spans.map((s) => s.startMs + s.durationMs), 1);
  const COLORS: Record<string, string> = {
    input: 'bg-brand-400', safety: 'bg-yellow-400', orchestrator: 'bg-purple-400',
    router: 'bg-indigo-400', agent: 'bg-blue-400', retrieval: 'bg-teal-400',
    llm: 'bg-emerald-400', output: 'bg-green-400',
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
        <span>0ms</span><span>{total}ms</span>
      </div>
      <div className="relative h-5 rounded-full bg-slate-100 overflow-hidden">
        {spans.map((s) => (
          <div
            key={s.id}
            title={`${s.name}: ${s.durationMs}ms`}
            className={`absolute top-0 h-full ${COLORS[s.type] ?? 'bg-slate-300'} opacity-80 hover:opacity-100 transition-opacity`}
            style={{
              left:  `${(s.startMs / total) * 100}%`,
              width: `${Math.max((s.durationMs / total) * 100, 1)}%`,
            }}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1">
        {spans.map((s) => (
          <span key={s.id} className="text-[10px] text-slate-400">{s.name}: <strong className="text-slate-600">{s.durationMs}ms</strong></span>
        ))}
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export function FlowPage() {
  const [tab, setTab] = useState<Tab>('chat');
  const [selectedAgent, setSelectedAgent] = useState('policy');
  const [playing, setPlaying] = useState(false);
  const [playKey, setPlayKey] = useState(0); // increment to force remount

  const { data: chatTrace, isLoading: chatLoading } = useQuery({
    queryKey: ['trace-chat', selectedAgent],
    queryFn: () => api.get<TraceData>(`/trace/chat?agent=${selectedAgent}`),
    staleTime: Infinity,
  });

  const { data: catalogTrace, isLoading: catalogLoading } = useQuery({
    queryKey: ['trace-catalog'],
    queryFn: () => api.get<TraceData>('/trace/catalog'),
    staleTime: Infinity,
  });

  const activeTrace = tab === 'chat' ? chatTrace : catalogTrace;
  const isLoading = tab === 'chat' ? chatLoading : catalogLoading;

  const handleReplay = useCallback(() => {
    setPlaying(false);
    setTimeout(() => {
      setPlayKey((k) => k + 1);
      setPlaying(true);
    }, 50);
  }, []);

  const handleComplete = useCallback(() => setPlaying(false), []);

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-5" data-testid="flow-page">

      {/* Header */}
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Agent Call Flow</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Visual pipeline showing how agents coordinate to answer a request
        </p>
      </div>

      {/* Tab bar */}
      <div className="flex border-b border-slate-200">
        {([['chat', 'Chat Request'], ['catalog', 'Catalog Lookup']] as [Tab, string][]).map(([t, label]) => (
          <button
            key={t}
            onClick={() => { setTab(t); setPlaying(false); }}
            className={`px-5 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
              tab === t ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
            data-testid={`flow-tab-${t}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Controls row */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Agent selector — chat tab only */}
        {tab === 'chat' && (
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-slate-600 shrink-0">Active agent:</label>
            <select
              value={selectedAgent}
              onChange={(e) => { setSelectedAgent(e.target.value); setPlaying(false); }}
              className="input-base text-sm w-auto"
              data-testid="agent-selector"
            >
              {AGENTS.map((a) => (
                <option key={a.id} value={a.id}>{a.label}</option>
              ))}
            </select>
          </div>
        )}

        {/* Replay */}
        <button
          onClick={handleReplay}
          disabled={isLoading || playing}
          className="btn-primary gap-2"
          data-testid="replay-btn"
        >
          {playing ? (
            <>
              <span className="h-3.5 w-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />
              Running…
            </>
          ) : (
            <>
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              {playing ? 'Running…' : 'Replay Animation'}
            </>
          )}
        </button>

        {/* Total time badge */}
        {activeTrace && (
          <span className="badge bg-slate-100 text-slate-600 text-xs ml-auto">
            Total: <strong>{activeTrace.totalMs}ms</strong>
          </span>
        )}
      </div>

      {/* Agent description — chat tab */}
      {tab === 'chat' && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 flex items-start gap-3">
          <div className="h-8 w-8 rounded-lg bg-brand-100 flex items-center justify-center shrink-0">
            <span className="text-base">🤖</span>
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-800">
              {AGENTS.find((a) => a.id === selectedAgent)?.label}
            </div>
            <div className="text-xs text-slate-500">
              {AGENTS.find((a) => a.id === selectedAgent)?.desc}
            </div>
          </div>
        </div>
      )}

      {/* Diagram */}
      {isLoading && (
        <div className="flex justify-center py-12">
          <span className="h-6 w-6 rounded-full border-2 border-brand-500 border-t-transparent animate-spin" />
        </div>
      )}

      {activeTrace && (
        <div className="card p-4">
          <AgentFlowDiagram
            key={`${tab}-${selectedAgent}-${playKey}`}
            trace={activeTrace}
            playing={playing}
            onComplete={handleComplete}
          />
        </div>
      )}

      {/* Timing bar */}
      {activeTrace && (
        <div className="card p-4 space-y-2">
          <h3 className="text-xs font-semibold text-slate-600 uppercase tracking-wider">Span Timeline</h3>
          <TimingBar spans={activeTrace.spans} />
        </div>
      )}

      {/* Legend */}
      <div className="card px-4 py-3">
        <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">Legend</h3>
        <Legend />
      </div>
    </div>
  );
}
