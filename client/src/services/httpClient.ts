const LOCAL_API_URL = 'http://localhost:3000';
// In a production build a missing VITE_API_BASE_URL means "same origin as the page",
// never a developer's machine.
export const API_BASE_URL: string = (
  import.meta.env.VITE_API_BASE_URL || (import.meta.env.DEV ? LOCAL_API_URL : '')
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
}

let refreshPromise: Promise<string | null> | null = null;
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

export async function refreshSession(): Promise<string | null> {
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

function clearSessionAndExpire() {
  getCache.clear();
  inFlightGets.clear();
  inMemoryAccessToken = null;
  localStorage.removeItem('mna_token');
  localStorage.removeItem('mna_refresh_token');
  localStorage.removeItem('mna_user');
  window.dispatchEvent(new CustomEvent('auth:expired'));
}

async function refreshAccessToken(): Promise<string | null> {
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
        return null;
      }

      const payload = await response.json().catch(() => null);
      const newAccessToken: string | undefined =
        payload?.accessToken ||
        payload?.access_token ||
        payload?.data?.accessToken ||
        payload?.data?.access_token;

      const refreshedUser = payload?.user || payload?.data?.user;

      if (!newAccessToken) {
        return null;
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

      return newAccessToken;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

async function request<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
  const token = inMemoryAccessToken;
  const { params, _retry, noCache: _noCache, ...customConfig } = options;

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
    if (!_retry) {
      const newToken = await refreshAccessToken();
      if (newToken) {
        return request<T>(endpoint, {
          ...options,
          _retry: true,
        });
      }
    }

    clearSessionAndExpire();
    throw new Error('Session expired. Please log in again.');
  }

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const errorMsg =
      data?.message || data?.error || `Request failed with status ${response.status}`;
    throw new Error(Array.isArray(errorMsg) ? errorMsg[0] : errorMsg);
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
