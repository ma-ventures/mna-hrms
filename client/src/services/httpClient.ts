const LOCAL_API_URL = 'http://localhost:3000';

/**
 * Dev only: talk to the API on the same host the page was opened from.
 * The sign-in cookie is SameSite=strict, so a page on localhost calling an API
 * on 192.168.x.x (or the other way round) never gets the cookie back, and every
 * reload signed you out. With this, http://localhost:5173 and
 * http://192.168.0.245:5173 (phone) both work with the same .env.
 */
function alignDevHost(url: string): string {
  if (!import.meta.env.DEV || typeof window === 'undefined' || !url) return url;
  try {
    const api = new URL(url);
    const page = window.location.hostname;
    const isLocal = (h: string) =>
      h === 'localhost' || h === '127.0.0.1' || /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(h);
    if (api.hostname !== page && isLocal(api.hostname) && isLocal(page)) {
      api.hostname = page;
      return api.toString();
    }
  } catch {
    // not an absolute URL; leave it
  }
  return url;
}

// In a production build a missing VITE_API_BASE_URL means "same origin as the page",
// never a developer's machine.
export const API_BASE_URL: string = alignDevHost(
  import.meta.env.VITE_API_BASE_URL || (import.meta.env.DEV ? LOCAL_API_URL : ''),
).replace(/\/$/, '');
const BASE_URL = API_BASE_URL;

if (!import.meta.env.DEV && !import.meta.env.VITE_API_BASE_URL) {
  console.error('VITE_API_BASE_URL is not set; API requests will go to the origin this page was served from.');
}

interface RequestOptions extends RequestInit {
  params?: Record<string, string | number | boolean | undefined>;
  _retry?: boolean;
  /** Skip the short-lived GET cache, for endpoints that return a new value on every call. */
  noCache?: boolean;
  /** Extra data the page can do without: a failure doesn't make pull-to-refresh say "Couldn't refresh". */
  optional?: boolean;
}

/** An error response from the API, with its HTTP status. */
export class HttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

/**
 * Whether a failure means "the refresh didn't work": network errors, server errors and an
 * ended session do. "Not found" (e.g. a server without a newer endpoint yet) and "no
 * permission" don't: retrying won't change them and the rest of the page loaded fine.
 */
function countsAsRefreshFailure(error: unknown): boolean {
  return !(error instanceof HttpError && (error.status === 403 || error.status === 404));
}

/** Why the session ended, as reported by the server (or 'network' when it couldn't be reached). */
export type SessionEndReason = 'expired' | 'signed-out' | 'replaced' | 'other-device';
export type RefreshResult = { token: string | null; reason?: SessionEndReason | 'network' };

let refreshPromise: Promise<RefreshResult> | null = null;
let inMemoryAccessToken: string | null = null;

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null) {
  inMemoryAccessToken = token;
}

export function clearAccessToken() {
  inMemoryAccessToken = null;
}

export async function refreshSession(): Promise<RefreshResult> {
  return refreshAccessToken();
}

const GET_CACHE_TTL_MS = 15_000;
const inFlightGets = new Map<string, Promise<unknown>>();
const getCache = new Map<string, { data: unknown; expiresAt: number }>();

function buildCacheKey(endpoint: string, params?: Record<string, string | number | boolean | undefined>) {
  const clean = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  if (!params) return clean;
  const entries = Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return entries.length > 0 ? `${clean}?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString()}` : clean;
}

export function invalidateHttpCache() {
  getCache.clear();
}

// Requests in flight and failures so far, so pull-to-refresh can tell when a page
// has finished loading and whether anything went wrong.
let pendingRequests = 0;
let failedRequests = 0;
const idleWaiters = new Set<() => void>();

/** Number of requests that have failed since the app started. */
export function getFailedRequestCount(): number {
  return failedRequests;
}

/** Resolves once no request is in flight. */
export function whenRequestsIdle(): Promise<void> {
  if (pendingRequests === 0) return Promise.resolve();
  return new Promise((resolve) => idleWaiters.add(resolve));
}

async function tracked<T>(run: () => Promise<T>, optional = false): Promise<T> {
  pendingRequests += 1;
  try {
    return await run();
  } catch (error) {
    if (!optional && countsAsRefreshFailure(error)) failedRequests += 1;
    throw error;
  } finally {
    pendingRequests -= 1;
    if (pendingRequests === 0) {
      idleWaiters.forEach((resolve) => resolve());
      idleWaiters.clear();
    }
  }
}

async function fetchWithTunnelFallback(
  endpoint: string,
  qs: string,
  init: RequestInit,
): Promise<Response> {
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = `${BASE_URL.replace(/\/$/, '')}${cleanEndpoint}${qs ? `?${qs}` : ''}`;

  const fetchInit: RequestInit = {
    ...init,
    credentials: 'include',
  };

  // Retrying against a local server is a development convenience (tunnel URLs go stale).
  if (!import.meta.env.DEV) {
    return fetch(url, fetchInit);
  }

  let response: Response;
  try {
    response = await fetch(url, fetchInit);
  } catch (netErr) {
    if (!url.startsWith('http://localhost:3000') && !url.startsWith('http://127.0.0.1:3000')) {
      const localUrl = `http://localhost:3000${cleanEndpoint}${qs ? `?${qs}` : ''}`;
      response = await fetch(localUrl, fetchInit);
    } else {
      throw netErr;
    }
  }

  if (response.status === 404 && !url.startsWith('http://localhost:3000') && !url.startsWith('http://127.0.0.1:3000')) {
    const localUrl = `http://localhost:3000${cleanEndpoint}${qs ? `?${qs}` : ''}`;
    try {
      const localResp = await fetch(localUrl, fetchInit);
      if (localResp.ok) {
        response = localResp;
      }
    } catch {
      // Local backend unreachable, retain original response
    }
  }

  return response;
}

function clearSessionAndExpire(reason: SessionEndReason = 'expired') {
  getCache.clear();
  inFlightGets.clear();
  inMemoryAccessToken = null;
  localStorage.removeItem('mna_token');
  localStorage.removeItem('mna_refresh_token');
  localStorage.removeItem('mna_user');
  localStorage.removeItem('mna_cal_recent'); // Attendance calendar's recent searches
  window.dispatchEvent(new CustomEvent('auth:expired', { detail: { reason } }));
}

async function refreshAccessToken(): Promise<RefreshResult> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      const response = await fetchWithTunnelFallback('/auth/refresh', '', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Tunnel-Skip-Anti-Phishing-Page': '1',
        },
      });

      if (!response.ok) {
        // 401 = the session really ended; anything else (5xx, proxy error) is treated
        // like the server being unreachable, so a hiccup doesn't sign anyone out.
        if (response.status !== 401) return { token: null, reason: 'network' };
        const body = await response.json().catch(() => null);
        const reason: SessionEndReason =
          body?.reason === 'expired' || body?.reason === 'replaced' || body?.reason === 'other-device'
            ? body.reason
            : 'signed-out';
        return { token: null, reason };
      }

      const payload = await response.json().catch(() => null);
      const newAccessToken: string | undefined =
        payload?.accessToken ||
        payload?.access_token ||
        payload?.data?.accessToken ||
        payload?.data?.access_token;

      const refreshedUser = payload?.user || payload?.data?.user;

      if (!newAccessToken) {
        return { token: null, reason: 'signed-out' };
      }

      inMemoryAccessToken = newAccessToken;
      if (refreshedUser) {
        localStorage.setItem('mna_user', JSON.stringify(refreshedUser));
      }

      window.dispatchEvent(
        new CustomEvent('auth:refreshed', {
          detail: { token: newAccessToken, user: refreshedUser },
        }),
      );

      return { token: newAccessToken };
    } catch {
      // Network error: the server couldn't be reached.
      return { token: null, reason: 'network' };
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

function request<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
  return tracked(() => sendRequest<T>(endpoint, options), options.optional);
}

async function sendRequest<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
  const token = inMemoryAccessToken;
  const { params, _retry, noCache: _noCache, optional: _optional, ...customConfig } = options;

  let qs = '';
  if (params) {
    const searchParams = new URLSearchParams();
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined) searchParams.append(key, String(val));
    });
    qs = searchParams.toString();
  }

  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    'X-Tunnel-Skip-Anti-Phishing-Page': '1',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...customConfig.headers,
  };

  const response = await fetchWithTunnelFallback(endpoint, qs, {
    ...customConfig,
    headers,
  });

  const isAuthEndpoint =
    endpoint.includes('/auth/login') || endpoint.includes('/auth/refresh');

  if (response.status === 401 && !isAuthEndpoint) {
    let reason: SessionEndReason = 'expired';
    if (!_retry) {
      const refreshed = await refreshAccessToken();
      if (refreshed.token) {
        return request<T>(endpoint, {
          ...options,
          _retry: true,
        });
      }
      if (refreshed.reason === 'network') {
        // Couldn't reach the server to renew the session: keep the user signed in.
        throw new Error('Could not reach the server. Check your connection and try again.');
      }
      reason = refreshed.reason ?? 'expired';
    }

    clearSessionAndExpire(reason);
    throw new Error('Session expired. Please log in again.');
  }

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const errorMsg =
      data?.message || data?.error || `Request failed with status ${response.status}`;
    throw new HttpError(Array.isArray(errorMsg) ? errorMsg[0] : errorMsg, response.status);
  }

  return data;
}

export const httpClient = {
  get: <T>(endpoint: string, options?: RequestOptions): Promise<T> => {
    if (options?.noCache) {
      return request<T>(endpoint, { ...options, method: 'GET' });
    }

    const key = buildCacheKey(endpoint, options?.params);
    const cached = getCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return Promise.resolve(cached.data as T);
    }

    const existing = inFlightGets.get(key);
    if (existing) {
      return existing as Promise<T>;
    }

    const promise = request<T>(endpoint, { ...options, method: 'GET' })
      .then((data) => {
        getCache.set(key, { data, expiresAt: Date.now() + GET_CACHE_TTL_MS });
        return data;
      })
      .finally(() => {
        inFlightGets.delete(key);
      });

    inFlightGets.set(key, promise);
    return promise;
  },

  post: <T>(endpoint: string, body?: any, options?: RequestOptions) => {
    getCache.clear();
    return request<T>(endpoint, {
      ...options,
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
    });
  },

  patch: <T>(endpoint: string, body?: any, options?: RequestOptions) => {
    getCache.clear();
    return request<T>(endpoint, {
      ...options,
      method: 'PATCH',
      body: body ? JSON.stringify(body) : undefined,
    });
  },

  put: <T>(endpoint: string, body?: any, options?: RequestOptions) => {
    getCache.clear();
    return request<T>(endpoint, {
      ...options,
      method: 'PUT',
      body: body ? JSON.stringify(body) : undefined,
    });
  },

  delete: <T>(endpoint: string, options?: RequestOptions) => {
    getCache.clear();
    return request<T>(endpoint, { ...options, method: 'DELETE' });
  },
};
