/**
 * Унших endpoint-ийн hook: { data, loading, error, reload }. Шинэ сан нэмэхгүй (AGENTS §2).
 *   const rooms = useApi('GET /api/rooms', { query: { date, shift_code } });
 * args өөрчлөгдвөл (JSON-оор харьцуулна) дахин татна; өмнөх хүсэлтийг цуцална. Шинэ args-ийн дата ирэх хүртэл data = undefined.
 * `null` args = татахгүй (жнь сонголт хийгдээгүй).
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { api, type AnyRoute, type ApiArgs, type ApiRes } from './client';
import { errorMessage } from './errors';

export interface ApiState<T> {
  data: T | undefined;
  loading: boolean;
  /** Хэрэглэгчид харуулах монгол тайлбар */
  error: string | null;
  reload: () => void;
}

export function useApi<R extends AnyRoute>(route: R, args: ApiArgs<R> | null = {} as ApiArgs<R>): ApiState<ApiRes<R>> {
  const key = args === null ? null : JSON.stringify(args);
  const [store, setStore] = useState<{ key: string; data: ApiRes<R> }>();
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
    api(route, { ...(argsRef.current as ApiArgs<R>), signal: ctrl.signal })
      .then((res) => {
        if (!ctrl.signal.aborted) setStore({ key, data: res });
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
  // Түлхүүр (args) солигдсон бол хуучин датаг буцаахгүй (өөр сар/ажилтны дата холилдохгүй); reload-д хадгална
  const data = store && store.key === key ? store.data : undefined;
  return { data, loading: loading || (key !== null && data === undefined && !error), error, reload };
}
