/**
 * OrdersReturnsPage — two-tab view: Orders and Returns.
 * Features: stats cards, searchable/filterable table, slide-in detail drawer.
 */

import React, { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ordersApi,
  type Order, type Return,
  type OrderStatus, type ReturnStatus, type Channel,
} from '../api/orders.js';

// ─── Shared helpers ───────────────────────────────────────────────────────────

function fmt(n: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ─── Status badges ────────────────────────────────────────────────────────────

const ORDER_STATUS: Record<OrderStatus, { label: string; cls: string }> = {
  pending:    { label: 'Pending',    cls: 'bg-yellow-100 text-yellow-700' },
  processing: { label: 'Processing', cls: 'bg-blue-100   text-blue-700'   },
  completed:  { label: 'Completed',  cls: 'bg-green-100  text-green-700'  },
  cancelled:  { label: 'Cancelled',  cls: 'bg-red-100    text-red-600'    },
};

const RETURN_STATUS: Record<ReturnStatus, { label: string; cls: string }> = {
  pending:   { label: 'Pending',   cls: 'bg-yellow-100 text-yellow-700' },
  approved:  { label: 'Approved',  cls: 'bg-blue-100   text-blue-700'   },
  completed: { label: 'Completed', cls: 'bg-green-100  text-green-700'  },
  rejected:  { label: 'Rejected',  cls: 'bg-red-100    text-red-600'    },
};

const CHANNEL_LABELS: Record<Channel, string> = {
  in_store: 'In Store', online: 'Online', phone: 'Phone',
};

const RETURN_REASON_LABELS: Record<string, string> = {
  size_fit: 'Size / Fit', defective: 'Defective', changed_mind: 'Changed Mind',
  gift_return: 'Gift Return', cancelled: 'Cancelled Order', outside_window: 'Outside Return Window', other: 'Other',
};

function OrderBadge({ status }: { status: OrderStatus }) {
  const c = ORDER_STATUS[status];
  return <span className={`badge text-xs ${c.cls}`}>{c.label}</span>;
}

function ReturnBadge({ status }: { status: ReturnStatus }) {
  const c = RETURN_STATUS[status];
  return <span className={`badge text-xs ${c.cls}`}>{c.label}</span>;
}

// ─── Stat card ────────────────────────────────────────────────────────────────

function StatCard({ label, value, sub, color }: { label: string; value: string; sub?: string; color: string }) {
  return (
    <div className="card p-4 space-y-1">
      <div className={`text-2xl font-bold ${color}`}>{value}</div>
      <div className="text-xs font-medium text-slate-700">{label}</div>
      {sub && <div className="text-xs text-slate-400">{sub}</div>}
    </div>
  );
}

// ─── Detail Drawer ────────────────────────────────────────────────────────────

function DrawerShell({ title, sub, onClose, children }: { title: string; sub?: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [onClose]);

  return (
    <>
      <div className="fixed inset-0 bg-black/30 z-40" onClick={onClose} aria-hidden />
      <div role="dialog" aria-modal className="fixed right-0 top-0 bottom-0 z-50 w-full max-w-md bg-white shadow-2xl flex flex-col">
        <div className="flex items-start justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <p className="text-xs font-mono text-slate-400 mb-0.5">{sub}</p>
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100" aria-label="Close">
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">{children}</div>
      </div>
    </>
  );
}

function OrderDrawer({ order, onClose }: { order: Order; onClose: () => void }) {
  return (
    <DrawerShell title={order.customerName} sub={order.id} onClose={onClose}>
      <div className="px-5 py-4 space-y-5">
        {/* Status + channel */}
        <div className="flex items-center gap-2 flex-wrap">
          <OrderBadge status={order.status} />
          <span className="badge bg-slate-100 text-slate-600 text-xs">{CHANNEL_LABELS[order.channel]}</span>
          <span className="badge bg-slate-100 text-slate-600 text-xs capitalize">{order.paymentStatus}</span>
          <span className="text-xs text-slate-400 ml-auto">{fmtDateTime(order.placedAt)}</span>
        </div>

        {/* Customer info */}
        <div className="rounded-xl border border-slate-100 divide-y divide-slate-100">
          {[
            { label: 'Customer',  value: order.customerName },
            { label: 'Email',     value: order.customerEmail },
            { label: 'Store',     value: order.storeId },
            { label: 'Placed',    value: fmtDateTime(order.placedAt) },
            { label: 'Completed', value: order.completedAt ? fmtDateTime(order.completedAt) : '—' },
          ].map(({ label, value }) => (
            <div key={label} className="flex items-center px-3 py-2 gap-3">
              <span className="text-xs text-slate-400 w-24 shrink-0">{label}</span>
              <span className="text-xs font-medium text-slate-800">{value}</span>
            </div>
          ))}
        </div>

        {/* Items */}
        <div>
          <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">Items</h3>
          <div className="space-y-2">
            {order.items.map((item, i) => (
              <div key={i} className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-800 truncate">{item.name}</div>
                  <div className="text-[10px] text-slate-400 font-mono">{item.sku} · qty {item.qty}</div>
                </div>
                <span className="text-xs font-semibold text-slate-700 shrink-0 ml-3">{fmt(item.total)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Totals */}
        <div className="rounded-xl border border-slate-200 overflow-hidden">
          {[
            { label: 'Subtotal', value: fmt(order.subtotal), bold: false },
            { label: 'Tax',      value: fmt(order.tax),      bold: false },
            { label: 'Total',    value: fmt(order.total),    bold: true  },
          ].map(({ label, value, bold }) => (
            <div key={label} className={`flex justify-between px-4 py-2.5 ${bold ? 'bg-slate-50 border-t border-slate-200' : ''}`}>
              <span className={`text-sm ${bold ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>{label}</span>
              <span className={`text-sm ${bold ? 'font-bold text-slate-900' : 'text-slate-700'}`}>{value}</span>
            </div>
          ))}
        </div>

        {/* Notes */}
        {order.notes && (
          <div className="rounded-xl border border-amber-100 bg-amber-50 px-3 py-2.5">
            <p className="text-xs font-medium text-amber-700 mb-0.5">Notes</p>
            <p className="text-xs text-amber-600">{order.notes}</p>
          </div>
        )}
      </div>
    </DrawerShell>
  );
}

function ReturnDrawer({ ret, onClose }: { ret: Return; onClose: () => void }) {
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: ({ status, notes }: { status: ReturnStatus; notes?: string }) =>
      ordersApi.updateReturn(ret.id, { status, notes }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['returns'] }); onClose(); },
  });

  return (
    <DrawerShell title={ret.customerName} sub={`${ret.id} · ${ret.orderId}`} onClose={onClose}>
      <div className="px-5 py-4 space-y-5">
        {/* Status + reason */}
        <div className="flex items-center gap-2 flex-wrap">
          <ReturnBadge status={ret.status} />
          <span className="badge bg-slate-100 text-slate-600 text-xs">{RETURN_REASON_LABELS[ret.reason] ?? ret.reason}</span>
          <span className="text-xs text-slate-400 ml-auto">{fmtDateTime(ret.requestedAt)}</span>
        </div>

        {/* Reason note */}
        {ret.reasonNote && (
          <div className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5">
            <p className="text-[10px] text-slate-400 mb-0.5">Customer note</p>
            <p className="text-xs text-slate-700 italic">"{ret.reasonNote}"</p>
          </div>
        )}

        {/* Return items */}
        <div>
          <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">Return Items</h3>
          <div className="space-y-2">
            {ret.items.map((item, i) => (
              <div key={i} className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-800 truncate">{item.name}</div>
                  <div className="text-[10px] text-slate-400 font-mono">{item.sku} · qty {item.qty}</div>
                </div>
                <span className="text-xs font-semibold text-green-700 shrink-0 ml-3">
                  {item.refundAmount > 0 ? `+${fmt(item.refundAmount)}` : 'No refund'}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Refund summary */}
        <div className="rounded-xl border border-slate-200 overflow-hidden">
          {[
            { label: 'Refund Total',  value: fmt(ret.refundTotal) },
            { label: 'Refund Method', value: ret.refundMethod.replace('_', ' ') },
            { label: 'Resolved',      value: ret.resolvedAt ? fmtDateTime(ret.resolvedAt) : 'Pending' },
          ].map(({ label, value }) => (
            <div key={label} className="flex justify-between px-4 py-2.5 border-b border-slate-100 last:border-0">
              <span className="text-sm text-slate-500">{label}</span>
              <span className="text-sm font-medium text-slate-800 capitalize">{value}</span>
            </div>
          ))}
        </div>

        {/* Staff notes */}
        {ret.notes && (
          <div className="rounded-xl border border-amber-100 bg-amber-50 px-3 py-2.5">
            <p className="text-xs font-medium text-amber-700 mb-0.5">Staff Notes</p>
            <p className="text-xs text-amber-600">{ret.notes}</p>
          </div>
        )}

        {/* Actions — pending/approved only */}
        {(ret.status === 'pending' || ret.status === 'approved') && (
          <div className="space-y-2 pt-1">
            <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Actions</h3>
            <div className="flex gap-2">
              {ret.status === 'pending' && (
                <button
                  onClick={() => mutation.mutate({ status: 'approved' })}
                  disabled={mutation.isPending}
                  className="btn-primary flex-1 text-sm"
                >Approve</button>
              )}
              {ret.status === 'approved' && (
                <button
                  onClick={() => mutation.mutate({ status: 'completed', notes: 'Refund processed.' })}
                  disabled={mutation.isPending}
                  className="btn-primary flex-1 text-sm"
                >Mark Complete</button>
              )}
              <button
                onClick={() => mutation.mutate({ status: 'rejected', notes: 'Rejected via admin panel.' })}
                disabled={mutation.isPending}
                className="btn-secondary flex-1 text-sm text-red-600 border-red-200 hover:bg-red-50"
              >Reject</button>
            </div>
          </div>
        )}
      </div>
    </DrawerShell>
  );
}

// ─── Orders tab ───────────────────────────────────────────────────────────────

function OrdersTab() {
  const [search, setSearch] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<OrderStatus | ''>('');
  const [channelFilter, setChannelFilter] = useState<Channel | ''>('');
  const [selected, setSelected] = useState<Order | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data, isLoading } = useQuery({
    queryKey: ['orders', debouncedQ, statusFilter, channelFilter],
    queryFn: () => ordersApi.listOrders({ q: debouncedQ || undefined, status: statusFilter || undefined, channel: channelFilter || undefined, limit: 50 }),
  });

  const s = data?.summary;

  return (
    <div className="space-y-4">
      {/* Stats */}
      {s && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <StatCard label="Total Revenue"  value={fmt(s.totalRevenue)}    sub="excl. cancelled"   color="text-brand-700" />
          <StatCard label="Completed"      value={String(s.completedCount)}  sub="orders"          color="text-green-600" />
          <StatCard label="Processing"     value={String(s.processingCount)} sub="in progress"     color="text-blue-600"  />
          <StatCard label="Pending"        value={String(s.pendingCount)}    sub="awaiting action" color="text-yellow-600"/>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-48 max-w-xs">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Order ID, customer, SKU…" className="input-base pl-9 text-sm" />
        </div>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value as OrderStatus | '')} className="input-base text-sm w-auto">
          <option value="">All Status</option>
          {(Object.keys(ORDER_STATUS) as OrderStatus[]).map(s => <option key={s} value={s}>{ORDER_STATUS[s].label}</option>)}
        </select>
        <select value={channelFilter} onChange={e => setChannelFilter(e.target.value as Channel | '')} className="input-base text-sm w-auto">
          <option value="">All Channels</option>
          {(Object.keys(CHANNEL_LABELS) as Channel[]).map(c => <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>)}
        </select>
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        {isLoading ? (
          <div className="flex justify-center py-12"><span className="h-6 w-6 rounded-full border-2 border-brand-500 border-t-transparent animate-spin" /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr className="text-xs text-slate-500 uppercase tracking-wider">
                  <th className="text-left px-4 py-2.5 font-semibold">Order</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Customer</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Channel</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Items</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Total</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Date</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data?.orders.map(order => (
                  <tr key={order.id} onClick={() => setSelected(order)}
                    className="hover:bg-brand-50 cursor-pointer transition-colors" data-testid="order-row">
                    <td className="px-4 py-3 font-mono text-xs text-brand-600">{order.id}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900 text-sm">{order.customerName}</div>
                      <div className="text-xs text-slate-400">{order.customerEmail}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{CHANNEL_LABELS[order.channel]}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{order.items.length} item{order.items.length !== 1 ? 's' : ''}</td>
                    <td className="px-4 py-3 text-sm font-semibold text-slate-800">{fmt(order.total)}</td>
                    <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">{fmtDate(order.placedAt)}</td>
                    <td className="px-4 py-3"><OrderBadge status={order.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data?.orders.length === 0 && <p className="text-center py-10 text-sm text-slate-500">No orders match your filters.</p>}
          </div>
        )}
      </div>

      {selected && <OrderDrawer order={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

// ─── Returns tab ──────────────────────────────────────────────────────────────

function ReturnsTab() {
  const [search, setSearch] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<ReturnStatus | ''>('');
  const [selected, setSelected] = useState<Return | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data, isLoading } = useQuery({
    queryKey: ['returns', debouncedQ, statusFilter],
    queryFn: () => ordersApi.listReturns({ q: debouncedQ || undefined, status: statusFilter || undefined, limit: 50 }),
  });

  const s = data?.summary;

  return (
    <div className="space-y-4">
      {/* Stats */}
      {s && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <StatCard label="Pending Review" value={String(s.pendingCount)}  sub="need action"     color="text-yellow-600" />
          <StatCard label="Approved"       value={String(s.approvedCount)} sub="awaiting refund" color="text-blue-600"   />
          <StatCard label="Completed"      value={String(s.completedCount)}sub="refunded"        color="text-green-600" />
          <StatCard label="Total Refunded" value={fmt(s.totalRefunded)}    sub="this period"     color="text-red-600"   />
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-48 max-w-xs">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Return ID, order, customer…" className="input-base pl-9 text-sm" />
        </div>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value as ReturnStatus | '')} className="input-base text-sm w-auto">
          <option value="">All Status</option>
          {(Object.keys(RETURN_STATUS) as ReturnStatus[]).map(s => <option key={s} value={s}>{RETURN_STATUS[s].label}</option>)}
        </select>
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        {isLoading ? (
          <div className="flex justify-center py-12"><span className="h-6 w-6 rounded-full border-2 border-brand-500 border-t-transparent animate-spin" /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr className="text-xs text-slate-500 uppercase tracking-wider">
                  <th className="text-left px-4 py-2.5 font-semibold">Return</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Order</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Customer</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Reason</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Items</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Refund</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Requested</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data?.returns.map(ret => (
                  <tr key={ret.id} onClick={() => setSelected(ret)}
                    className="hover:bg-brand-50 cursor-pointer transition-colors" data-testid="return-row">
                    <td className="px-4 py-3 font-mono text-xs text-brand-600">{ret.id}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500">{ret.orderId}</td>
                    <td className="px-4 py-3 text-sm font-medium text-slate-900">{ret.customerName}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">{RETURN_REASON_LABELS[ret.reason] ?? ret.reason}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{ret.items.length} item{ret.items.length !== 1 ? 's' : ''}</td>
                    <td className="px-4 py-3 text-sm font-semibold text-red-600">{ret.refundTotal > 0 ? fmt(ret.refundTotal) : '—'}</td>
                    <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">{fmtDate(ret.requestedAt)}</td>
                    <td className="px-4 py-3"><ReturnBadge status={ret.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data?.returns.length === 0 && <p className="text-center py-10 text-sm text-slate-500">No returns match your filters.</p>}
          </div>
        )}
      </div>

      {selected && <ReturnDrawer ret={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

type Tab = 'orders' | 'returns';

export function OrdersReturnsPage() {
  const [tab, setTab] = useState<Tab>('orders');

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-5" data-testid="orders-returns-page">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Orders & Returns</h1>
        <p className="text-sm text-slate-500 mt-0.5">Manage in-store, online and phone orders and process return requests</p>
      </div>

      {/* Tab bar */}
      <div className="flex border-b border-slate-200">
        {([['orders','Orders'], ['returns','Returns']] as [Tab, string][]).map(([t, label]) => (
          <button key={t} onClick={() => setTab(t)}
            className={`px-5 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
              tab === t ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
            data-testid={`tab-${t}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'orders'  && <OrdersTab />}
      {tab === 'returns' && <ReturnsTab />}
    </div>
  );
}
