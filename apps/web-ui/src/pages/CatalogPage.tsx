/**
 * CatalogPage — product catalog with live search, category/brand/status filters,
 * and a slide-in detail drawer for any SKU.
 */

import React, { useState, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { catalogApi, type Product, type StockStatus, type CatalogParams } from '../api/catalog.js';

// ─── Status badge ─────────────────────────────────────────────────────────────

const STATUS_CFG: Record<StockStatus, { label: string; cls: string }> = {
  in_stock:     { label: 'In Stock',     cls: 'bg-green-100 text-green-700' },
  low_stock:    { label: 'Low Stock',    cls: 'bg-yellow-100 text-yellow-700' },
  out_of_stock: { label: 'Out of Stock', cls: 'bg-red-100 text-red-700' },
};

function StatusBadge({ status }: { status: StockStatus }) {
  const cfg = STATUS_CFG[status];
  return <span className={`badge text-xs ${cfg.cls}`}>{cfg.label}</span>;
}

// ─── Detail Drawer ────────────────────────────────────────────────────────────

function DetailDrawer({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const drawerRef = useRef<HTMLDivElement>(null);

  // Close on Escape
  useEffect(() => {
    function handler(e: KeyboardEvent) { if (e.key === 'Escape') onClose(); }
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  if (!product) return null;

  const cfg = STATUS_CFG[product.status];

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/30 z-40"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Drawer */}
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${product.name} details`}
        className="fixed right-0 top-0 bottom-0 z-50 w-full max-w-md bg-white shadow-2xl flex flex-col animate-slide-up"
        data-testid="sku-drawer"
      >
        {/* Header */}
        <div className="flex items-start justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <p className="text-xs font-mono text-slate-400 mb-0.5">{product.sku}</p>
            <h2 className="text-base font-semibold text-slate-900 leading-snug">{product.name}</h2>
            <p className="text-sm text-slate-500">{product.brand}</p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
            aria-label="Close"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">

          {/* Price + status row */}
          <div className="flex items-center justify-between">
            <span className="text-2xl font-bold text-slate-900">${product.price.toLocaleString()}</span>
            <StatusBadge status={product.status} />
          </div>

          {/* Description */}
          <p className="text-sm text-slate-600 leading-relaxed">{product.description}</p>

          {/* Spec grid */}
          <div className="rounded-xl border border-slate-100 divide-y divide-slate-100">
            {[
              { label: 'SKU',          value: product.sku },
              { label: 'Category',     value: product.category },
              { label: 'Color',        value: product.color },
              { label: 'Material',     value: product.material },
              { label: 'Dimensions',   value: product.dimensions },
              { label: 'Store Location', value: product.location },
            ].map(({ label, value }) => (
              <div key={label} className="flex items-center px-3 py-2.5 gap-3">
                <span className="text-xs text-slate-400 w-28 shrink-0">{label}</span>
                <span className="text-xs font-medium text-slate-800">{value}</span>
              </div>
            ))}
          </div>

          {/* Stock meter */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">Stock level</span>
              <span className={`font-semibold ${cfg.cls.split(' ')[1]}`}>
                {product.stock} unit{product.stock !== 1 ? 's' : ''}
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  product.status === 'in_stock' ? 'bg-green-500' :
                  product.status === 'low_stock' ? 'bg-yellow-400' : 'bg-red-400'
                }`}
                style={{ width: `${Math.min(100, (product.stock / (product.reorderPoint * 3)) * 100)}%` }}
              />
            </div>
            <p className="text-xs text-slate-400">Reorder point: {product.reorderPoint} units</p>
          </div>
        </div>

        {/* Footer — Ask Assistant */}
        <div className="px-5 py-4 border-t border-slate-100">
          <a
            href={`/chat?q=${encodeURIComponent(`Tell me more about SKU ${product.sku}: ${product.name}`)}`}
            className="btn-primary w-full justify-center gap-2"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"
              />
            </svg>
            Ask Assistant about this item
          </a>
        </div>
      </div>
    </>
  );
}

// ─── Product Row ──────────────────────────────────────────────────────────────

function ProductRow({ product, onClick }: { product: Product; onClick: () => void }) {
  return (
    <tr
      className="hover:bg-brand-50 cursor-pointer transition-colors group"
      onClick={onClick}
      data-testid="catalog-row"
    >
      <td className="px-4 py-3">
        <span className="font-mono text-xs text-slate-500 group-hover:text-brand-600 transition-colors">
          {product.sku}
        </span>
      </td>
      <td className="px-4 py-3">
        <div className="font-medium text-sm text-slate-900 leading-snug">{product.name}</div>
        <div className="text-xs text-slate-400">{product.color} · {product.material}</div>
      </td>
      <td className="px-4 py-3 text-sm text-slate-600">{product.brand}</td>
      <td className="px-4 py-3 text-sm text-slate-600">{product.category}</td>
      <td className="px-4 py-3 text-sm font-medium text-slate-800">${product.price.toLocaleString()}</td>
      <td className="px-4 py-3 text-sm text-slate-600 font-mono">{product.location}</td>
      <td className="px-4 py-3">
        <StatusBadge status={product.status} />
      </td>
      <td className="px-4 py-3 text-xs text-slate-500 text-right">{product.stock}</td>
    </tr>
  );
}

// ─── SKU Lookup Bar ───────────────────────────────────────────────────────────

function SkuLookup({ onFound }: { onFound: (p: Product) => void }) {
  const [sku, setSku] = useState('');
  const [error, setError] = useState('');

  const { refetch, isFetching } = useQuery({
    queryKey: ['sku-lookup', sku],
    queryFn: () => catalogApi.getBySku(sku.trim().toUpperCase()),
    enabled: false,
    retry: false,
  });

  async function handleLookup(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!sku.trim()) return;
    const result = await refetch();
    if (result.data) {
      onFound(result.data);
    } else {
      setError(`SKU "${sku.trim().toUpperCase()}" not found.`);
    }
  }

  return (
    <form onSubmit={handleLookup} className="flex items-center gap-2">
      <div className="relative">
        <input
          type="text"
          value={sku}
          onChange={(e) => { setSku(e.target.value); setError(''); }}
          placeholder="Quick SKU lookup…"
          className="input-base pr-24 font-mono text-sm w-52"
          data-testid="sku-input"
        />
        {error && (
          <p className="absolute top-full mt-1 left-0 text-xs text-red-600 whitespace-nowrap">{error}</p>
        )}
      </div>
      <button
        type="submit"
        disabled={!sku.trim() || isFetching}
        className="btn-secondary text-sm shrink-0"
        data-testid="sku-lookup-btn"
      >
        {isFetching ? (
          <span className="h-3.5 w-3.5 rounded-full border-2 border-slate-400 border-t-transparent animate-spin" />
        ) : (
          'Look Up'
        )}
      </button>
    </form>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export function CatalogPage() {
  const [params, setParams] = useState<CatalogParams>({ limit: 50 });
  const [search, setSearch] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => setParams((p) => ({ ...p, q: search || undefined, offset: 0 })), 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data, isLoading, error } = useQuery({
    queryKey: ['catalog', params],
    queryFn: () => catalogApi.list(params),
    staleTime: 60_000,
  });

  function setFilter(key: keyof CatalogParams, value: string) {
    setParams((p) => ({ ...p, [key]: value || undefined, offset: 0 }));
  }

  const categories = data?.categories ?? [];
  const brands = data?.brands ?? [];

  return (
    <div className="flex flex-col h-full" data-testid="catalog-page">

      {/* Toolbar */}
      <div className="border-b border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center gap-3">
        <h1 className="text-base font-semibold text-slate-900 mr-2">Product Catalog</h1>

        {/* Search */}
        <div className="relative flex-1 min-w-48 max-w-xs">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, SKU, brand…"
            className="input-base pl-9 text-sm"
            data-testid="catalog-search"
          />
        </div>

        {/* Category filter */}
        <select
          value={params.category ?? ''}
          onChange={(e) => setFilter('category', e.target.value)}
          className="input-base text-sm w-auto"
          data-testid="category-filter"
        >
          <option value="">All Categories</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>

        {/* Brand filter */}
        <select
          value={params.brand ?? ''}
          onChange={(e) => setFilter('brand', e.target.value)}
          className="input-base text-sm w-auto"
          data-testid="brand-filter"
        >
          <option value="">All Brands</option>
          {brands.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>

        {/* Status filter */}
        <select
          value={params.status ?? ''}
          onChange={(e) => setFilter('status', e.target.value as StockStatus)}
          className="input-base text-sm w-auto"
          data-testid="status-filter"
        >
          <option value="">All Status</option>
          <option value="in_stock">In Stock</option>
          <option value="low_stock">Low Stock</option>
          <option value="out_of_stock">Out of Stock</option>
        </select>

        <div className="ml-auto">
          <SkuLookup onFound={setSelectedProduct} />
        </div>
      </div>

      {/* Summary bar */}
      {data && (
        <div className="px-4 py-2 bg-slate-50 border-b border-slate-100 text-xs text-slate-500 flex items-center gap-3">
          <span>{data.total} item{data.total !== 1 ? 's' : ''}</span>
          {params.q && <span className="badge bg-brand-100 text-brand-700">"{params.q}"</span>}
          {params.category && <span className="badge bg-slate-200 text-slate-600">{params.category}</span>}
          {params.brand && <span className="badge bg-slate-200 text-slate-600">{params.brand}</span>}
          {params.status && <span className={`badge ${STATUS_CFG[params.status].cls}`}>{STATUS_CFG[params.status].label}</span>}
          {(params.q || params.category || params.brand || params.status) && (
            <button
              onClick={() => { setSearch(''); setParams({ limit: 50 }); }}
              className="text-brand-600 hover:underline text-xs"
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      {/* Table */}
      <div className="flex-1 overflow-auto">
        {isLoading && (
          <div className="flex items-center justify-center py-16">
            <span className="h-6 w-6 rounded-full border-2 border-brand-500 border-t-transparent animate-spin" />
          </div>
        )}

        {error && (
          <div className="p-8 text-center text-sm text-red-600">Failed to load catalog. Please try again.</div>
        )}

        {data && data.products.length === 0 && (
          <div className="p-12 text-center text-sm text-slate-500">No items match your filters.</div>
        )}

        {data && data.products.length > 0 && (
          <table className="min-w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10">
              <tr className="text-xs text-slate-500 uppercase tracking-wider">
                <th className="text-left px-4 py-2.5 font-semibold">SKU</th>
                <th className="text-left px-4 py-2.5 font-semibold">Product</th>
                <th className="text-left px-4 py-2.5 font-semibold">Brand</th>
                <th className="text-left px-4 py-2.5 font-semibold">Category</th>
                <th className="text-left px-4 py-2.5 font-semibold">Price</th>
                <th className="text-left px-4 py-2.5 font-semibold">Location</th>
                <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                <th className="text-right px-4 py-2.5 font-semibold">Units</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.products.map((p) => (
                <ProductRow
                  key={p.sku}
                  product={p}
                  onClick={() => setSelectedProduct(p)}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Detail drawer */}
      <DetailDrawer product={selectedProduct} onClose={() => setSelectedProduct(null)} />
    </div>
  );
}
