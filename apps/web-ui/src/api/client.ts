/**
 * Typed HTTP client for the SAKS Web API.
 *
 * - Automatically injects Authorization: Bearer <token>
 * - On 401, attempts a single token refresh then retries
 * - Throws ApiError with structured status + message for all non-2xx responses
 */

const BASE = '/api/v1';

// ─── ApiError ────────────────────────────────────────────────────────────────

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// ─── Token accessor (injected by auth store after initialisation) ─────────────

let _getToken: (() => string | null) | null = null;
let _refreshToken: (() => Promise<string | null>) | null = null;

export function configureClient(opts: {
  getToken: () => string | null;
  refreshToken: () => Promise<string | null>;
}) {
  _getToken = opts.getToken;
  _refreshToken = opts.refreshToken;
}

// ─── Core fetch wrapper ───────────────────────────────────────────────────────

async function request<T>(
  path: string,
  init: RequestInit = {},
  _retry = true,
): Promise<T> {
  const token = _getToken?.();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const resp = await fetch(`${BASE}${path}`, { ...init, headers });

  // Token expired — attempt refresh once
  if (resp.status === 401 && _retry && _refreshToken) {
    const newToken = await _refreshToken();
    if (newToken) {
      return request<T>(path, init, false);
    }
  }

  if (!resp.ok) {
    let body: unknown;
    try {
      const text = await resp.text();
      try { body = JSON.parse(text); } catch { body = text; }
    } catch { body = null; }
    const message =
      typeof body === 'object' && body !== null && 'message' in body
        ? String((body as { message: unknown }).message)
        : `HTTP ${resp.status}`;
    throw new ApiError(resp.status, message, body);
  }

  // 204 No Content
  if (resp.status === 204) return undefined as unknown as T;

  return resp.json() as Promise<T>;
}

// ─── Convenience methods ──────────────────────────────────────────────────────

export const api = {
  get: <T>(path: string, init?: RequestInit) =>
    request<T>(path, { ...init, method: 'GET' }),

  post: <T>(path: string, body?: unknown, init?: RequestInit) =>
    request<T>(path, {
      ...init,
      method: 'POST',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),

  put: <T>(path: string, body?: unknown, init?: RequestInit) =>
    request<T>(path, {
      ...init,
      method: 'PUT',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),

  patch: <T>(path: string, body?: unknown, init?: RequestInit) =>
    request<T>(path, {
      ...init,
      method: 'PATCH',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),

  delete: <T>(path: string, init?: RequestInit) =>
    request<T>(path, { ...init, method: 'DELETE' }),
};
