/**
 * Унших endpoint-ийн hook: { data, loading, error, reload, stale, cachedAt, pending }. Шинэ сан нэмэхгүй (AGENTS §2).
 *   const rooms = useApi('GET /api/rooms', { query: { date, shift_code } });
 * args өөрчлөгдвөл (JSON-оор харьцуулна) дахин татна; өмнөх хүсэлтийг цуцална. Шинэ args-ийн дата ирэх хүртэл data = undefined.
 * `null` args = татахгүй (жнь сонголт хийгдээгүй).
 * A08-2: GET нь офлайн кэшээр (`cachedCall`) — сүлжээгүй үед сүүлийн дата (`stale`, `cachedAt`), илгээгээгүй засвар давхарласан (`pending`).
 * Синк дууссан / сүлжээ сэргэсэн үед stale/pending дата автоматаар дахин татагдана.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { cachedCall } from '@/offline/offline-client';
import { useSyncState } from '@/offline/use-sync-state';

import { api, buildPath, buildQuery, type AnyRoute, type ApiArgs, type ApiRes } from './client';
import { errorMessage } from './errors';

export interface ApiState<T> {
  data: T | undefined;
  loading: boolean;
  /** Хэрэглэгчид харуулах монгол тайлбар */
  error: string | null;
  reload: () => void;
  /** true = сүлжээгүй тул төхөөрөмжийн кэшээс */
  stale?: boolean;
  /** Датаг серверээс авсан цаг (UTC ISO) */
  cachedAt?: string | null;
  /** Илгээгээгүй (дараалалд буй) засвар давхарласан */
  pending?: boolean;
}

interface Stored<T> {
  key: string;
  data: T;
  stale: boolean;
  cachedAt: string | null;
  pending: boolean;
}

export function useApi<R extends AnyRoute>(route: R, args: ApiArgs<R> | null = {} as ApiArgs<R>): ApiState<ApiRes<R>> {
  const key = args === null ? null : JSON.stringify(args);
  const [store, setStore] = useState<Stored<ApiRes<R>>>();
  const [loading, setLoading] = useState(key !== null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const argsRef = useRef(args);
  argsRef.current = args;

  useEffect(() => {
    if (key === null) {
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    const a = argsRef.current as ApiArgs<R>;
    const { params, query } = a as { params?: Record<string, string | number>; query?: object };
    let path: string;
    try {
      path = buildPath(route, params) + buildQuery(query);
    } catch (e) {
      setError(errorMessage(e));
      setLoading(false);
      return;
    }
    cachedCall(path, () => api(route, { ...a, signal: ctrl.signal }))
      .then((res) => {
        if (!ctrl.signal.aborted) setStore({ key, data: res.data, stale: res.stale, cachedAt: res.cachedAt, pending: res.pending });
      })
      .catch((e) => {
        if (ctrl.signal.aborted || (e as Error)?.name === 'AbortError') return;
        setError(errorMessage(e));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [route, key, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);

  // Синк/сүлжээ өөрчлөгдөхөд хуучирсан (stale) эсвэл давхарласан (pending) датаг шинэчилнэ
  const sync = useSyncState();
  const cur = store && store.key === key ? store : undefined;
  // Кэшгүй офлайн алдаа (OfflineCacheMissError) ч сүлжээ сэргэхэд автоматаар дахин татна
  const needsRefresh = (!!cur && (cur.stale || cur.pending)) || (!cur && !!error);
  const signal = `${sync.online}|${sync.syncing}|${sync.lastSyncAt}|${sync.pendingCount}`;
  const lastSignal = useRef(signal);
  // Зөрчил шийдэгдэхэд (жнь «Миний утгаар» илгээсэн) серверийн дата өөрчлөгдсөн байж болно
  const conflictCount = sync.conflicts.length;
  const lastConflicts = useRef(conflictCount);
  const dirty = useRef(false);
  useEffect(() => {
    if (conflictCount < lastConflicts.current) dirty.current = true;
    lastConflicts.current = conflictCount;
    const changed = lastSignal.current !== signal;
    lastSignal.current = signal;
    if (!changed && !dirty.current) return;
    if ((needsRefresh || dirty.current) && sync.online && !sync.syncing && key !== null) {
      dirty.current = false;
      reload();
    }
  }, [signal, conflictCount, needsRefresh, sync.online, sync.syncing, key, reload]);

  // Түлхүүр (args) солигдсон бол хуучин датаг буцаахгүй (өөр сар/ажилтны дата холилдохгүй); reload-д хадгална
  const data = cur?.data;
  return {
    data,
    loading: loading || (key !== null && data === undefined && !error),
    error,
    reload,
    stale: cur?.stale ?? false,
    cachedAt: cur?.cachedAt ?? null,
    pending: cur?.pending ?? false,
  };
}
