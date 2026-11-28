export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

type Json = Record<string, unknown> | unknown[] | undefined;

export async function api<T = unknown>(path: string, opts: { method?: string; body?: Json; keepalive?: boolean } = {}): Promise<T> {
  const res = await fetch(path.startsWith('/api') ? path : `/api${path}`, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
    keepalive: opts.keepalive,
  });
  const text = await res.text();
  let data: any = undefined;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = text;
  }
  if (!res.ok) throw new ApiError(res.status, data?.message ?? res.statusText, data?.error);
  return data as T;
}

export const get = <T>(p: string) => api<T>(p);
export const post = <T>(p: string, body: Json = {}) => api<T>(p, { method: 'POST', body });
export const put = <T>(p: string, body: Json = {}) => api<T>(p, { method: 'PUT', body });
export const patch = <T>(p: string, body: Json = {}) => api<T>(p, { method: 'PATCH', body });
export const del = <T>(p: string) => api<T>(p, { method: 'DELETE' });
