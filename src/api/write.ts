/**
 * Бичих хүсэлт (A08-2 холболт): офлайн дараалалд орох 6 зам (`QUEUEABLE_ROUTES`) → `submitWrite`;
 * бусад (импорт, өрөө, тохиргоо) → шууд `api`.
 *
 *   const res = await apiWrite('PATCH /api/employees/:id', { params: { id }, body });
 *   if (isQueued(res)) …   // сүлжээгүй — дараалалд хадгалсан, синк хийгдэхэд илгээгдэнэ
 */
import { submitWrite } from '@/offline/offline-client';
import { isQueueableRoute } from '@/offline/ops';
import type { EnqueueInput } from '@/offline/sync-engine';

import { api, type AnyRoute, type ApiArgs, type ApiRes } from './client';

/** Дараалалд хадгалсан бичилт (сервер хараахан хүлээж аваагүй). */
export interface QueuedWrite {
  queued: true;
  op_id: string;
}

export function isQueued(v: unknown): v is QueuedWrite {
  return !!v && typeof v === 'object' && (v as { queued?: unknown }).queued === true && typeof (v as { op_id?: unknown }).op_id === 'string';
}

export type WriteRes<R extends AnyRoute> = ApiRes<R> | QueuedWrite;

export async function apiWrite<R extends AnyRoute>(route: R, args: ApiArgs<R>): Promise<WriteRes<R>> {
  if (!isQueueableRoute(route)) return api(route, args);
  const { params, body } = args as { params?: Record<string, string | number>; body?: Record<string, unknown> };
  const input = { route, params, body: body ?? {} } as unknown as EnqueueInput;
  const r = await submitWrite(input, () => api(route, args));
  return r.queued ? { queued: true, op_id: r.op_id } : r.data;
}
