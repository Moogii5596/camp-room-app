// A04-3: POST /api/sync (PRD §6 #14) — офлайн дарааллыг дарааллаар нь дотоод router-ээр оруулна; op бүр тусдаа
// (нэг нь 409 бол бусад үргэлжилнэ). Зөвхөн SyncOp-ийн 6 зам; импорт офлайн ✖.
import type {
  ApiErrorBody,
  BulkMovementResponse,
  ConflictBody,
  ConflictItem,
  SyncOpResult,
  SyncRequest,
  SyncResponse,
  WriteResult,
} from '../../../src/domain/types/api';
import { all } from './data';
import { deviceOf, invalid, reqInt } from './http';
import type { RouteDef } from './router';
import type { Env } from '../index';

const MAX_OPS = 200;

/** SyncOp-ийн зам → :id параметртэй эсэх */
const ALLOWED: Record<string, boolean> = {
  'PATCH /api/employees/:id': true,
  'POST /api/employees': false,
  'PUT /api/employees/:id/stays': true,
  'POST /api/stays/arrivals': false,
  'POST /api/stays/departures': false,
  'POST /api/stays/room-move': false,
};

const MOVEMENT = new Set(['POST /api/stays/arrivals', 'POST /api/stays/departures']);

type OpError = ApiErrorBody['error'];
const err = (op_id: string, message: string, code: OpError['code'] = 'validation'): SyncOpResult => ({
  op_id,
  status: 'error',
  error: { code, message },
});

/** Бөөн ирэлт/явалтын 200 хариу дахь results[].reason='conflict' → ConflictBody (офлайн дараалал анзаарна) */
async function movementConflict(
  db: D1Database,
  body: Record<string, unknown>,
  res: BulkMovementResponse,
): Promise<ConflictBody | null> {
  const ids = (res.results ?? []).filter((r) => !r.ok && r.reason === 'conflict').map((r) => r.employee_id);
  if (!ids.length) return null;
  const date = typeof body.date === 'string' ? body.date : undefined;
  const info = await all<{ employee_id: number; updated_at: string | null; device: string | null }>(
    db,
    `SELECT j.value AS employee_id,
            (SELECT MAX(updated_at) FROM stays WHERE employee_id = j.value) AS updated_at,
            (SELECT device FROM change_log WHERE employee_id = j.value ORDER BY id DESC LIMIT 1) AS device
     FROM json_each(?1) AS j`,
    JSON.stringify(ids),
  ).catch(() => []);
  const byId = new Map(info.map((i) => [Number(i.employee_id), i]));
  const emps = Array.isArray(body.employees) ? (body.employees as Array<{ employee_id?: unknown; code?: unknown }>) : [];
  const conflicts: ConflictItem[] = ids.map((id) => {
    const m = emps.find((e) => Number(e?.employee_id) === id);
    const code = typeof m?.code === 'string' ? m.code : typeof body.code === 'string' ? body.code : null;
    return {
      employee_id: id,
      ...(date ? { date } : {}),
      field: 'stays',
      server_value: null,
      your_value: code,
      server_updated_at: byId.get(id)?.updated_at ?? '',
      server_device: byId.get(id)?.device ?? null,
    };
  });
  return { error: { code: 'conflict', message: 'Өөр төхөөрөмж саяхан өөрчилсөн байна.' }, conflicts };
}

async function sync(db: D1Database, env: Env, body: SyncRequest): Promise<SyncResponse> {
  if (!Array.isArray(body.ops)) throw invalid('ops: жагсаалт байна.');
  if (body.ops.length > MAX_OPS) throw invalid(`ops хэт олон (≤${MAX_OPS}).`);
  const device = deviceOf(body);
  const { router } = await import('./index');
  const results: SyncOpResult[] = [];
  for (const [i, op] of body.ops.entries()) {
    const op_id = typeof op?.op_id === 'string' && op.op_id ? op.op_id.slice(0, 100) : `#${i}`;
    if (!op || typeof op !== 'object') {
      results.push(err(op_id, `ops[${i}] буруу.`));
      continue;
    }
    const route = (op as { route?: unknown }).route;
    if (typeof route !== 'string' || !(route in ALLOWED)) {
      results.push(err(op_id, `Зөвшөөрөгдөөгүй зам: ${String(route)}.`));
      continue;
    }
    const opBody = (op as { body?: unknown }).body;
    if (!opBody || typeof opBody !== 'object' || Array.isArray(opBody)) {
      results.push(err(op_id, 'body: JSON объект байна.'));
      continue;
    }
    const [method, pattern] = route.split(' ');
    let path = pattern;
    if (ALLOWED[route]) {
      try {
        const id = reqInt((op as { params?: { id?: unknown } }).params?.id, 'params.id', 1);
        path = pattern.replace(':id', String(id));
      } catch (e) {
        results.push(err(op_id, (e as Error).message));
        continue;
      }
    }
    const b = opBody as Record<string, unknown>;
    const withDevice = typeof b.device === 'string' && b.device.trim() ? b : { ...b, device };
    const res = await router.dispatch(env, method, path, new URLSearchParams(), async () => withDevice);
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.status === 409) {
      results.push({ op_id, status: 'conflict', conflict: json as unknown as ConflictBody });
    } else if (res.ok && json) {
      const conflict = MOVEMENT.has(route) ? await movementConflict(db, withDevice, json as unknown as BulkMovementResponse) : null;
      results.push({ op_id, status: conflict ? 'conflict' : 'ok', ...(conflict ? { conflict } : {}), result: json as unknown as WriteResult });
    } else {
      const e = (json as ApiErrorBody | null)?.error;
      results.push({ op_id, status: 'error', error: e ?? { code: 'internal', message: `HTTP ${res.status}` } });
    }
  }
  return { results };
}

export const routes: RouteDef[] = [{ route: 'POST /api/sync', handler: async (ctx) => sync(ctx.db, ctx.env, await ctx.body<SyncRequest>()) }];
