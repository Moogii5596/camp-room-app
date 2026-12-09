/**
 * Төрөлтэй API клиент — гэрээ `src/domain/types/api.ts` (`ApiRoutes`), нэвтрэлт `auth.ts` (`AuthRoutes`).
 *
 *   const res = await api('GET /api/rooms', { query: { date } });
 *   await api('PATCH /api/employees/:id', { params: { id }, body });
 *
 * - Cookie (`camp_session`) хөтөч өөрөө илгээнэ (`credentials: 'same-origin'`, нэг домэйн).
 * - 409 → `ConflictError`, бусад алдаа → `ApiError`; 401 → `onUnauthorized` сонсогчид (нэвтрэх дэлгэц).
 * - Mock: `EXPO_PUBLIC_API_MOCK=1` үед `ApiRoutes` mock-оос (L1-ийн endpoint бэлэн болтол). Нэвтрэлт үргэлж бодит.
 */
import type { ApiRoute, ApiRoutes } from '@/domain/types/api';
import type { AuthRoutes } from '@/domain/types/auth';

import { ApiError, ConflictError, isApiErrorBody, isConflictBody } from './errors';

type AllRoutes = ApiRoutes & AuthRoutes;
export type AnyRoute = keyof AllRoutes;

type PathParamNames<P extends string> = P extends `${string}:${infer Name}/${infer Rest}`
  ? Name | PathParamNames<`/${Rest}`>
  : P extends `${string}:${infer Name}`
    ? Name
    : never;
type PathOf<R extends string> = R extends `${string} ${infer P}` ? P : never;
type ParamsOf<R extends string> = [PathParamNames<PathOf<R>>] extends [never]
  ? { params?: undefined }
  : { params: Record<PathParamNames<PathOf<R>>, string | number> };

type QueryOf<R extends AnyRoute> = AllRoutes[R] extends { query: infer Q } ? { query?: Q } : { query?: undefined };
type BodyOf<R extends AnyRoute> = AllRoutes[R] extends { body: infer B } ? { body: B } : { body?: undefined };

export type ApiArgs<R extends AnyRoute> = ParamsOf<R> & QueryOf<R> & BodyOf<R> & { signal?: AbortSignal };
export type ApiRes<R extends AnyRoute> = AllRoutes[R]['res'];

/** Mock горим (build үед EXPO_PUBLIC_API_MOCK=1). */
export const API_MOCK = process.env.EXPO_PUBLIC_API_MOCK === '1';

const unauthorizedListeners = new Set<() => void>();
/** 401 ирэхэд (cookie дууссан) дуудагдана. Буцаах функц = сонсохоо болих. */
export function onUnauthorized(fn: () => void): () => void {
  unauthorizedListeners.add(fn);
  return () => unauthorizedListeners.delete(fn);
}

export function buildPath(route: string, params?: Record<string, string | number>): string {
  const path = route.slice(route.indexOf(' ') + 1);
  return path.replace(/:([a-z_]+)/g, (_, name: string) => {
    const v = params?.[name];
    if (v === undefined || v === '') throw new Error(`Missing path param: ${name}`);
    return encodeURIComponent(String(v));
  });
}

export function buildQuery(query?: object): string {
  if (!query) return '';
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    sp.append(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

let mockModule: Promise<typeof import('./mock')> | null = null;

export async function api<R extends AnyRoute>(route: R, args: ApiArgs<R> = {} as ApiArgs<R>): Promise<ApiRes<R>> {
  const { params, query, body, signal } = args as {
    params?: Record<string, string | number>;
    query?: object;
    body?: unknown;
    signal?: AbortSignal;
  };

  if (API_MOCK && !route.includes('/api/auth/')) {
    mockModule ??= import('./mock');
    const mock = await mockModule;
    try {
      return (await mock.handleMock(route as ApiRoute, { params, query, body, signal })) as ApiRes<R>;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) unauthorizedListeners.forEach((fn) => fn());
      throw e;
    }
  }

  const method = route.slice(0, route.indexOf(' '));
  const url = buildPath(route, params) + buildQuery(query);
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ApiError(0, 'network', 'Сүлжээнд холбогдсонгүй.');
  }

  const text = await res.text();
  let data: unknown = undefined;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
  }

  if (res.ok) {
    if (data === undefined) throw new ApiError(res.status, 'internal', 'Серверээс буруу хариу ирлээ.');
    return data as ApiRes<R>;
  }
  if (res.status === 409 && isConflictBody(data)) throw new ConflictError(data);
  if (res.status === 401) unauthorizedListeners.forEach((fn) => fn());
  if (isApiErrorBody(data)) {
    throw new ApiError(res.status, data.error.code, data.error.message, data.error.details);
  }
  throw new ApiError(res.status, res.status >= 500 ? 'internal' : 'http', `Алдаа (${res.status}).`);
}
