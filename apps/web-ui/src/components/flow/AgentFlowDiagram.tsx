/**
 * AgentFlowDiagram — animated multi-agent pipeline visualiser.
 *
 * Renders a vertical flow of span nodes connected by animated lines.
 * Each node lights up in sequence when `playing` is true.
 * Agent-router nodes expand into a branch fan showing all agents.
 */

import React, { useEffect, useState, useRef } from 'react';

// ─── Types ────────────────────────────────────────────────────────────────────

export type SpanType = 'input' | 'safety' | 'orchestrator' | 'router' | 'agent' | 'retrieval' | 'llm' | 'output';
export type SpanStatus = 'idle' | 'active' | 'done' | 'error';

export interface Span {
  id: string;
  name: string;
  type: SpanType;
  status: SpanStatus;
  startMs: number;
  durationMs: number;
  description: string;
  meta: Record<string, unknown>;
}

export interface AgentBranch {
  id: string;
  label: string;
  active: boolean;
  durationMs: number | null;
}

export interface TraceData {
  traceId: string;
  pipeline: 'chat' | 'catalog';
  totalMs: number;
  spans: Span[];
  agentBranches?: AgentBranch[];
}

// ─── Visual config per span type ──────────────────────────────────────────────

const TYPE_CFG: Record<SpanType, { bg: string; border: string; icon: string; dot: string }> = {
  input:        { bg: 'bg-brand-50',   border: 'border-brand-200',  dot: 'bg-brand-500',   icon: '→' },
  safety:       { bg: 'bg-yellow-50',  border: 'border-yellow-300', dot: 'bg-yellow-500',  icon: '🛡' },
  orchestrator: { bg: 'bg-purple-50',  border: 'border-purple-300', dot: 'bg-purple-500',  icon: '⚙' },
  router:       { bg: 'bg-indigo-50',  border: 'border-indigo-300', dot: 'bg-indigo-500',  icon: '⑂' },
  agent:        { bg: 'bg-blue-50',    border: 'border-blue-300',   dot: 'bg-blue-500',    icon: '🤖' },
  retrieval:    { bg: 'bg-teal-50',    border: 'border-teal-300',   dot: 'bg-teal-500',    icon: '🔍' },
  llm:          { bg: 'bg-emerald-50', border: 'border-emerald-300',dot: 'bg-emerald-500', icon: '✨' },
  output:       { bg: 'bg-green-50',   border: 'border-green-300',  dot: 'bg-green-500',   icon: '✓' },
};

// ─── Connector line ───────────────────────────────────────────────────────────

function Connector({ active, animated }: { active: boolean; animated: boolean }) {
  return (
    <div className="flex justify-center py-0.5">
      <div className={`w-0.5 h-6 rounded-full transition-colors duration-300 ${
        active ? 'bg-brand-400' : 'bg-slate-200'
      } ${animated ? 'animate-pulse' : ''}`} />
    </div>
  );
}

// ─── Branch fan (agent router) ────────────────────────────────────────────────

function AgentBranchFan({ branches, visibleIdx }: { branches: AgentBranch[]; visibleIdx: number }) {
  const AGENT_COLORS: Record<string, string> = {
    product:   'border-blue-300   bg-blue-50   text-blue-700',
    policy:    'border-purple-300 bg-purple-50 text-purple-700',
    training:  'border-indigo-300 bg-indigo-50 text-indigo-700',
    inventory: 'border-teal-300   bg-teal-50   text-teal-700',
    fallback:  'border-slate-300  bg-slate-50  text-slate-600',
  };

  return (
    <div className="flex justify-center py-1">
      {/* Horizontal connector */}
      <div className="flex items-center gap-2">
        {branches.map((b, i) => (
          <div
            key={b.id}
            className={`transition-all duration-500 ${i <= visibleIdx ? 'opacity-100 scale-100' : 'opacity-0 scale-90'}`}
          >
            <div className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium flex flex-col items-center gap-0.5 min-w-[80px]
              ${b.active
                ? `${AGENT_COLORS[b.id] ?? 'border-blue-300 bg-blue-50 text-blue-700'} shadow-sm ring-1 ring-offset-1 ${b.id === 'product' ? 'ring-blue-300' : b.id === 'policy' ? 'ring-purple-300' : b.id === 'training' ? 'ring-indigo-300' : b.id === 'inventory' ? 'ring-teal-300' : 'ring-slate-300'}`
                : 'border-slate-200 bg-white text-slate-400'
              }`}
          >
              <span className="text-[10px] leading-none">{b.active ? '●' : '○'}</span>
              <span className="leading-tight text-center">{b.label}</span>
              {b.active && b.durationMs !== null && (
                <span className="text-[10px] opacity-70">{b.durationMs}ms</span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Span node card ───────────────────────────────────────────────────────────

function SpanNode({
  span,
  state,
  expanded,
  onToggle,
}: {
  span: Span;
  state: 'idle' | 'active' | 'done';
  expanded: boolean;
  onToggle: () => void;
}) {
  const cfg = TYPE_CFG[span.type];
  const hasMeta = Object.keys(span.meta).length > 0;

  return (
    <div
      className={`rounded-xl border transition-all duration-300 overflow-hidden
        ${state === 'idle'   ? 'border-slate-200 bg-white opacity-50' : ''}
        ${state === 'active' ? `${cfg.border} ${cfg.bg} shadow-md ring-2 ring-offset-1 ring-brand-300` : ''}
        ${state === 'done'   ? `${cfg.border} ${cfg.bg}` : ''}
      `}
      data-testid={`flow-node-${span.id}`}
    >
      <div
        className="flex items-center gap-3 px-3 py-2.5 cursor-pointer select-none"
        onClick={hasMeta ? onToggle : undefined}
      >
        {/* Status dot / spinner */}
        <div className={`h-7 w-7 rounded-lg flex items-center justify-center shrink-0 text-base
          ${state === 'idle'   ? 'bg-slate-100' : cfg.bg}
        `}>
          {state === 'active' ? (
            <span className="h-3.5 w-3.5 rounded-full border-2 border-brand-500 border-t-transparent animate-spin inline-block" />
          ) : (
            <span>{cfg.icon}</span>
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`text-sm font-semibold leading-tight ${state === 'idle' ? 'text-slate-400' : 'text-slate-900'}`}>
              {span.name}
            </span>
            {state === 'done' && (
              <span className="badge bg-white border border-slate-200 text-slate-500 text-[10px]">
                {span.durationMs}ms
              </span>
            )}
            {state === 'active' && (
              <span className="badge bg-brand-100 text-brand-700 text-[10px] animate-pulse">running</span>
            )}
          </div>
          <p className={`text-xs leading-snug mt-0.5 ${state === 'idle' ? 'text-slate-300' : 'text-slate-500'}`}>
            {span.description}
          </p>
        </div>

        {hasMeta && state === 'done' && (
          <svg
            className={`h-3.5 w-3.5 text-slate-400 shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`}
            fill="none" viewBox="0 0 24 24" stroke="currentColor"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        )}
      </div>

      {/* Expanded meta */}
      {expanded && state === 'done' && hasMeta && (
        <div className="border-t border-slate-100 px-3 py-2 bg-white/60">
          <div className="grid grid-cols-2 gap-x-4 gap-y-1">
            {Object.entries(span.meta).map(([k, v]) => {
              if (Array.isArray(v)) return (
                <div key={k} className="col-span-2 flex items-start gap-2">
                  <span className="text-[10px] text-slate-400 w-28 shrink-0 pt-0.5">{k}</span>
                  <div className="flex flex-wrap gap-1">
                    {(v as string[]).map((s) => (
                      <span key={s} className="badge bg-slate-100 text-slate-600 text-[10px]">{s}</span>
                    ))}
                  </div>
                </div>
              );
              return (
                <div key={k} className="flex items-center gap-2">
                  <span className="text-[10px] text-slate-400 w-28 shrink-0">{k}</span>
                  <span className={`text-[10px] font-medium ${
                    v === true ? 'text-green-600' : v === false ? 'text-slate-500' : 'text-slate-700'
                  }`}>
                    {String(v)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Main diagram ─────────────────────────────────────────────────────────────

interface Props {
  trace: TraceData;
  playing: boolean;
  onComplete?: () => void;
}

export function AgentFlowDiagram({ trace, playing, onComplete }: Props) {
  const [activeIdx, setActiveIdx] = useState<number>(-1);
  const [branchVisibleIdx, setBranchVisibleIdx] = useState(-1);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spans = trace.spans;
  const routerIdx = spans.findIndex((s) => s.type === 'router');

  // Run / reset animation
  useEffect(() => {
    if (!playing) { setActiveIdx(-1); setBranchVisibleIdx(-1); return; }

    setActiveIdx(0);
    setBranchVisibleIdx(-1);

    let idx = 0;

    function advance() {
      const span = spans[idx];
      // dwell on each span proportional to its duration (capped for UX)
      const dwell = Math.min(Math.max(span.durationMs * 1.5, 300), 1200);

      timerRef.current = setTimeout(() => {
        // If this is the router, fan branches out
        if (span.type === 'router' && trace.agentBranches) {
          let bi = 0;
          const branchInterval = setInterval(() => {
            setBranchVisibleIdx(bi);
            bi++;
            if (bi >= (trace.agentBranches?.length ?? 0)) clearInterval(branchInterval);
          }, 120);
        }

        idx++;
        if (idx < spans.length) {
          setActiveIdx(idx);
          advance();
        } else {
          setActiveIdx(spans.length); // all done
          onComplete?.();
        }
      }, dwell);
    }

    advance();
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  function nodeState(i: number): 'idle' | 'active' | 'done' {
    if (activeIdx < 0) return 'idle';
    if (i < activeIdx) return 'done';
    if (i === activeIdx) return 'active';
    return 'idle';
  }

  return (
    <div className="space-y-0 select-none" data-testid="agent-flow-diagram">
      {spans.map((span, i) => (
        <React.Fragment key={span.id}>
          <SpanNode
            span={span}
            state={nodeState(i)}
            expanded={!!expanded[span.id]}
            onToggle={() => setExpanded((e) => ({ ...e, [span.id]: !e[span.id] }))}
          />

          {/* Branch fan after the router node */}
          {i === routerIdx && trace.agentBranches && (
            <>
              <Connector active={activeIdx > i} animated={activeIdx === i + 1} />
              <AgentBranchFan branches={trace.agentBranches} visibleIdx={branchVisibleIdx} />
            </>
          )}

          {i < spans.length - 1 && !(i === routerIdx && trace.agentBranches) && (
            <Connector active={activeIdx > i} animated={activeIdx === i + 1} />
          )}
          {i === routerIdx && trace.agentBranches && (
            <Connector active={activeIdx > i + 1} animated={activeIdx === i + 2} />
          )}
        </React.Fragment>
      ))}
    </div>
  );
}
