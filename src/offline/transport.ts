// A08-2: сүлжээний давхарга. Анхдагч нь `fetch`; L2-ийн `api()` (src/api/client.ts)-ийг тарьж болно —
// алдааг duck-typing-ээр (`status`, `code`) ангилна, тиймээс `ApiError`/`ConflictError`-той нийцнэ.
import type { SyncRequest, SyncResponse } from '@/domain/types/api';

/** `ApiError`-той ижил хэлбэр (status 0 = сүлжээгүй). */
export class OfflineHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'OfflineHttpError';
  }
}

/** POST /api/sync илгээгч. Амжилтгүй бол `{status, code}`-той алдаа шиднэ (status 0 / code 'network' = сүлжээгүй). */
export type SyncTransport = (req: SyncRequest) => Promise<SyncResponse>;

export type ErrorKind = 'network' | 'auth' | 'retry' | 'fatal' | 'abort';

/** Алдааг ангилна: сүлжээ / 401 / дахин оролдох (429, 5xx) / бусад (4xx). */
export function classifyError(e: unknown): ErrorKind {
  const x = e as { name?: string; status?: unknown; code?: unknown } | null;
  if (x?.name === 'AbortError') return 'abort';
  const status = typeof x?.status === 'number' ? x.status : undefined;
  if (x?.code === 'network' || status === 0 || e instanceof TypeError) return 'network';
  if (status === undefined) return 'network';
  if (status === 401) return 'auth';
  if (status === 429 || status >= 500 || status === 408) return 'retry';
  return 'fatal';
}

export interface FetchJsonOptions {
  baseUrl?: string;
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

/** Энгийн JSON fetch (cookie: same-origin). Алдаа → OfflineHttpError. */
export async function fetchJson<T>(path: string, opts: FetchJsonOptions = {}): Promise<T> {
  const f = opts.fetchImpl ?? globalThis.fetch;
  let res: Response;
  try {
    res = await f(`${opts.baseUrl ?? ''}${path}`, {
      method: opts.method ?? 'GET',
      credentials: 'same-origin',
      headers: opts.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new OfflineHttpError(0, 'network', 'Сүлжээнд холбогдсонгүй.');
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (res.ok && data !== undefined) return data as T;
  const err = (data as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | undefined)?.error;
  throw new OfflineHttpError(
    res.status,
    err?.code ?? (res.status >= 500 ? 'internal' : 'http'),
    err?.message ?? `Алдаа (${res.status}).`,
    err?.details,
  );
}

/** Анхдагч sync transport (fetch). L2: `(body) => api('POST /api/sync', { body })`. */
export function fetchSyncTransport(opts: Omit<FetchJsonOptions, 'method' | 'body'> = {}): SyncTransport {
  return (req) => fetchJson<SyncResponse>('/api/sync', { ...opts, method: 'POST', body: req });
}
