/**
 * Product Catalog API — list, search, and SKU lookup
 */

import { api } from './client.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export interface Product {
  sku: string;
  name: string;
  brand: string;
  category: string;
  price: number;
  stock: number;
  reorderPoint: number;
  location: string;
  status: StockStatus;
  color: string;
  material: string;
  dimensions: string;
  description: string;
}

export interface CatalogResponse {
  products: Product[];
  total: number;
  categories: string[];
  brands: string[];
}

export interface CatalogParams {
  q?: string;
  category?: string;
  brand?: string;
  status?: StockStatus;
  limit?: number;
  offset?: number;
}

// ─── API ─────────────────────────────────────────────────────────────────────

export const catalogApi = {
  list: (params: CatalogParams = {}) => {
    const qs = new URLSearchParams();
    if (params.q)        qs.set('q', params.q);
    if (params.category) qs.set('category', params.category);
    if (params.brand)    qs.set('brand', params.brand);
    if (params.status)   qs.set('status', params.status);
    if (params.limit)    qs.set('limit', String(params.limit));
    if (params.offset)   qs.set('offset', String(params.offset));
    return api.get<CatalogResponse>(`/catalog?${qs}`);
  },

  getBySku: (sku: string) =>
    api.get<Product>(`/catalog/${encodeURIComponent(sku)}`),
};
