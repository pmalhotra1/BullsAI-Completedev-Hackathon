/**
 * Orders & Returns API
 */

import { api } from './client.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export type OrderStatus   = 'pending' | 'processing' | 'completed' | 'cancelled';
export type PaymentStatus = 'pending' | 'paid' | 'refunded' | 'partial';
export type Channel       = 'in_store' | 'online' | 'phone';
export type ReturnStatus  = 'pending' | 'approved' | 'completed' | 'rejected';
export type ReturnReason  = 'size_fit' | 'defective' | 'changed_mind' | 'gift_return' | 'cancelled' | 'outside_window' | 'other';
export type RefundMethod  = 'original_payment' | 'store_credit' | 'none';

export interface OrderItem {
  sku: string;
  name: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface Order {
  id: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  storeId: string;
  associateId: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  channel: Channel;
  placedAt: string;
  completedAt: string | null;
  subtotal: number;
  tax: number;
  total: number;
  items: OrderItem[];
  notes: string;
}

export interface ReturnItem {
  sku: string;
  name: string;
  qty: number;
  unitPrice: number;
  refundAmount: number;
}

export interface Return {
  id: string;
  orderId: string;
  customerId: string;
  customerName: string;
  storeId: string;
  associateId: string;
  status: ReturnStatus;
  reason: ReturnReason;
  reasonNote: string;
  items: ReturnItem[];
  refundTotal: number;
  refundMethod: RefundMethod;
  requestedAt: string;
  resolvedAt: string | null;
  notes: string;
}

export interface OrderSummary {
  totalRevenue: number;
  completedCount: number;
  processingCount: number;
  pendingCount: number;
}

export interface ReturnSummary {
  pendingCount: number;
  approvedCount: number;
  completedCount: number;
  totalRefunded: number;
}

// ─── API ─────────────────────────────────────────────────────────────────────

export const ordersApi = {
  listOrders: (params: { status?: OrderStatus; channel?: Channel; q?: string; limit?: number; offset?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.status)  qs.set('status', params.status);
    if (params.channel) qs.set('channel', params.channel);
    if (params.q)       qs.set('q', params.q);
    if (params.limit)   qs.set('limit', String(params.limit));
    if (params.offset)  qs.set('offset', String(params.offset));
    return api.get<{ orders: Order[]; total: number; summary: OrderSummary }>(`/orders?${qs}`);
  },

  getOrder: (id: string) => api.get<Order>(`/orders/${id}`),

  listReturns: (params: { status?: ReturnStatus; q?: string; limit?: number; offset?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.status)  qs.set('status', params.status);
    if (params.q)       qs.set('q', params.q);
    if (params.limit)   qs.set('limit', String(params.limit));
    if (params.offset)  qs.set('offset', String(params.offset));
    return api.get<{ returns: Return[]; total: number; summary: ReturnSummary }>(`/returns?${qs}`);
  },

  getReturn: (id: string) => api.get<Return>(`/returns/${id}`),

  updateReturn: (id: string, patch: Partial<Pick<Return, 'status' | 'notes' | 'refundMethod'>>) =>
    api.patch<Return>(`/returns/${id}`, patch),

  createReturn: (body: {
    orderId: string;
    reason: ReturnReason;
    reasonNote?: string;
    items?: ReturnItem[];
    refundMethod?: RefundMethod;
    notes?: string;
  }) => api.post<Return>('/returns', body),
};
