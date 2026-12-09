// A08-2: офлайн дарааллын op-ийн цэвэр функцууд — зам шалгах, зөрчлийн дараа expected_updated_at шинэчлэх,
// хүлээгдэж буй засварыг уншсан датад давхарлах (optimistic). React/IndexedDB-ээс хамаарахгүй.
import type {
  ConflictBody,
  EmployeeDto,
  GetEmployeeResponse,
  GetStaysResponse,
  ListEmployeesResponse,
  StayDto,
  SyncOp,
} from '@/domain/types/api';

export type SyncRoute = SyncOp['route'];

/** `/api/sync`-ээр дараалалд орох 6 зам (worker/src/api/sync.ts ALLOWED-тай ижил). Импорт ✖ (PRD §6 #14). */
export const QUEUEABLE_ROUTES: readonly SyncRoute[] = [
  'PATCH /api/employees/:id',
  'POST /api/employees',
  'PUT /api/employees/:id/stays',
  'POST /api/stays/arrivals',
  'POST /api/stays/departures',
  'POST /api/stays/room-move',
];

export function isQueueableRoute(route: string): route is SyncRoute {
  return (QUEUEABLE_ROUTES as readonly string[]).includes(route);
}

export class OfflineQueueError extends Error {
  constructor(
    readonly code: 'online_only' | 'unsupported_route' | 'invalid_op',
    message: string,
  ) {
    super(message);
    this.name = 'OfflineQueueError';
  }
}

/** Дараалалд орох боломжгүй бол шиднэ (импорт = онлайн л). */
export function assertQueueable(route: string): asserts route is SyncRoute {
  if (/\/api\/import/.test(route)) throw new OfflineQueueError('online_only', 'Импортыг зөвхөн сүлжээтэй үед хийнэ.');
  if (!isQueueableRoute(route)) throw new OfflineQueueError('unsupported_route', 'Энэ үйлдлийг сүлжээгүй үед хийх боломжгүй.');
}

const trimOrNull = (v: string | null | undefined) => (v == null ? null : v.trim());

/**
 * Хариу гээгдсэн op-ийг дахин илгээхэд сервер өөрийн бичилтийг «зөрчил» гэж буцаана (op_id-аар давхардал шалгадаггүй):
 * бүх зөрчил энэ төхөөрөмжийнх бөгөөд серверийн утга = манай утга → аль хэдийн бичигдсэн гэж үзнэ.
 */
export function isEchoConflict(conflict: ConflictBody | undefined, device: string): boolean {
  const list = conflict?.conflicts ?? [];
  return (
    list.length > 0 &&
    list.every((c) => c.server_device === device && trimOrNull(c.server_value) === trimOrNull(c.your_value) && c.your_value !== null)
  );
}

/**
 * `isEchoConflict` + замаас хамаарсан хамгаалалт (A09-шалгалт): төхөөрөмжийн нэр давхцаж болно (анхдагч «Android утас»),
 * тиймээс зөвхөн бүх засвар нь зөрчлийн жагсаалтад утгаараа таарсан үед л «бичигдсэн» гэж үзнэ.
 *  - PUT stays: op-ийн өдөр бүр (код null биш) зөрчилд байх ёстой — зарим өдөр нь л зөрчилтэй бол бусад нь бичигдээгүй.
 *  - PATCH ажилтан: дахин илгээхэд сервер өөрчлөлтгүй → ok буцаадаг; 409 бол жинхэнэ зөрчил гэж үзнэ.
 *  - room-move/ирэлт/явалт: зөрчилд зөвхөн нэг утга (эхний өдрийн өрөө / код) байдаг → баталгаагүй, UI-д харуулна.
 */
export function isEchoReplay(op: SyncOp, conflict: ConflictBody | undefined, device: string): boolean {
  if (op.route !== 'PUT /api/employees/:id/stays' || !isEchoConflict(conflict, device)) return false;
  const dates = new Set((conflict?.conflicts ?? []).map((c) => c.date));
  return op.body.days.every((d) => d.code !== null && d.room_no === undefined && dates.has(d.date));
}

/**
 * Автоматаар (expected шинэчилж) дахин илгээж болох зам: зөрчлийн server_updated_at нь тухайн мөрийнх (өдөр/ажилтан).
 * room-move, ирэлт/явалтын server_updated_at = олон өдрийн хамгийн шинэ → өөр төхөөрөмжийн өмнөх засварыг нууж болно.
 */
export const REBASE_ROUTES: readonly SyncRoute[] = ['PUT /api/employees/:id/stays', 'PATCH /api/employees/:id'];

/** Бүх зөрчил энэ клиентийн өмнө амжилттай илгээсэн op-оос (updated_at-аар) үүссэн эсэх. */
export function isSelfInflicted(conflict: ConflictBody | undefined, ownWrites: ReadonlySet<string>): boolean {
  const list = conflict?.conflicts ?? [];
  return list.length > 0 && list.every((c) => !!c.server_updated_at && ownWrites.has(c.server_updated_at));
}

const maxIso = (xs: string[]) => xs.reduce((a, b) => (b > a ? b : a), '');

/**
 * Зөрчлийн дараа «миний утгаар дахин илгээх»: expected_updated_at = серверийн одоогийн updated_at.
 * Бөөн ирэлт/явалтад зөвхөн зөрчилтэй ажилтнуудыг үлдээнэ (бусад нь аль хэдийн бичигдсэн).
 */
export function rebaseOp(op: SyncOp, conflict: ConflictBody): SyncOp {
  const items = conflict.conflicts ?? [];
  const latest = maxIso(items.map((c) => c.server_updated_at).filter(Boolean)) || null;
  switch (op.route) {
    case 'PUT /api/employees/:id/stays': {
      const byDate = new Map(items.filter((c) => c.date).map((c) => [c.date!, c.server_updated_at]));
      return {
        ...op,
        body: {
          ...op.body,
          expected_updated_at: latest ?? op.body.expected_updated_at,
          days: op.body.days.map((d) => (byDate.has(d.date) ? { ...d, expected_updated_at: byDate.get(d.date)! } : d)),
        },
      };
    }
    case 'PATCH /api/employees/:id':
      return { ...op, body: { ...op.body, expected_updated_at: latest ?? op.body.expected_updated_at } };
    case 'POST /api/stays/room-move':
      return { ...op, body: { ...op.body, expected_updated_at: latest ?? op.body.expected_updated_at } };
    case 'POST /api/stays/arrivals':
    case 'POST /api/stays/departures': {
      const byEmp = new Map(items.filter((c) => c.employee_id != null).map((c) => [c.employee_id!, c.server_updated_at]));
      const employees = op.body.employees
        .filter((e) => byEmp.size === 0 || byEmp.has(e.employee_id))
        .map((e) => (byEmp.has(e.employee_id) ? { ...e, expected_updated_at: byEmp.get(e.employee_id)! || null } : e));
      return { ...op, body: { ...op.body, employees } } as SyncOp;
    }
    default:
      return op;
  }
}

// ── Optimistic давхарга: хүлээгдэж буй засварыг GET хариунд хэрэгжүүлнэ ──

function parsePath(key: string): { path: string; query: URLSearchParams } {
  const i = key.indexOf('?');
  return i < 0 ? { path: key, query: new URLSearchParams() } : { path: key.slice(0, i), query: new URLSearchParams(key.slice(i + 1)) };
}

const EMPLOYEE_FIELDS = ['emp_code', 'surname', 'name', 'job_position', 'shift_code', 'phone', 'department', 'active'] as const;

function patchEmployee(e: EmployeeDto, ops: readonly SyncOp[]): { e: EmployeeDto; hit: boolean } {
  let hit = false;
  let cur = e;
  for (const op of ops) {
    if (op.route !== 'PATCH /api/employees/:id' || Number(op.params.id) !== e.id) continue;
    hit = true;
    const next = { ...cur } as Record<string, unknown>;
    for (const f of EMPLOYEE_FIELDS) if (op.body[f] !== undefined) next[f] = op.body[f];
    cur = next as unknown as EmployeeDto;
  }
  return { e: cur, hit };
}

function patchStays(employeeId: number, month: string | null, stays: StayDto[], ops: readonly SyncOp[]): { stays: StayDto[]; hit: boolean } {
  let hit = false;
  const byDate = new Map(stays.map((s) => [s.date, s]));
  for (const op of ops) {
    if (op.route !== 'PUT /api/employees/:id/stays' || Number(op.params.id) !== employeeId) continue;
    for (const d of op.body.days) {
      if (month && !d.date.startsWith(month)) continue;
      hit = true;
      const prev = byDate.get(d.date);
      if (d.code === null) byDate.delete(d.date);
      else
        byDate.set(d.date, {
          employee_id: employeeId,
          date: d.date,
          room_no: d.room_no !== undefined ? d.room_no : (prev?.room_no ?? null),
          raw_room: prev?.raw_room ?? null,
          code: d.code.trim().toUpperCase(),
          source: 'гараар',
          planned: false,
          updated_at: prev?.updated_at ?? '',
        });
    }
  }
  return { stays: hit ? [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1)) : stays, hit };
}

/**
 * Хүлээгдэж буй op-уудыг GET хариунд давхарлана (энгийн тохиолдол): ажилтны мэдээлэл (PATCH) ба өдрийн код (PUT stays).
 * Дүн (totals), самбар, дүүргэлтийг дахин тооцохгүй — тэнд `pending` тугаар «илгээгээгүй засвартай» гэж харуулна.
 */
export function applyPendingOps<T>(key: string, data: T, ops: readonly SyncOp[]): { data: T; pending: boolean } {
  if (!ops.length || !data || typeof data !== 'object') return { data, pending: false };
  const { path, query } = parsePath(key);
  let m: RegExpMatchArray | null;
  if ((m = path.match(/^\/api\/employees\/(\d+)\/stays$/))) {
    const d = data as unknown as GetStaysResponse;
    const id = Number(m[1]);
    const s = patchStays(id, query.get('month'), d.stays ?? [], ops);
    const e = d.employee ? patchEmployee(d.employee, ops) : { e: d.employee, hit: false };
    if (!s.hit && !e.hit) return { data, pending: hasOpFor(id, ops) };
    return { data: { ...d, stays: s.stays, employee: e.e } as unknown as T, pending: true };
  }
  if ((m = path.match(/^\/api\/employees\/(\d+)$/))) {
    const d = data as unknown as GetEmployeeResponse;
    const e = d.employee ? patchEmployee(d.employee, ops) : { e: d.employee, hit: false };
    return e.hit ? { data: { ...d, employee: e.e } as unknown as T, pending: true } : { data, pending: hasOpFor(Number(m[1]), ops) };
  }
  if (path === '/api/employees') {
    const d = data as unknown as ListEmployeesResponse;
    if (!Array.isArray(d.items)) return { data, pending: false };
    let any = false;
    const items = d.items.map((it) => {
      const r = patchEmployee(it, ops);
      any ||= r.hit;
      return r.e;
    });
    return any ? { data: { ...d, items } as unknown as T, pending: true } : { data, pending: false };
  }
  return { data, pending: false };
}

/** Тухайн ажилтанд хамаатай хүлээгдэж буй op байгаа эсэх (UI-д «илгээгээгүй» тэмдэг). */
export function hasOpFor(employeeId: number, ops: readonly SyncOp[]): boolean {
  return ops.some((op) => {
    switch (op.route) {
      case 'PATCH /api/employees/:id':
      case 'PUT /api/employees/:id/stays':
        return Number(op.params.id) === employeeId;
      case 'POST /api/stays/room-move':
        return op.body.employee_id === employeeId;
      case 'POST /api/stays/arrivals':
      case 'POST /api/stays/departures':
        return op.body.employees.some((e) => e.employee_id === employeeId);
      default:
        return false;
    }
  });
}

const MOVEMENT_REASON: Record<string, string> = {
  over_capacity: 'өрөө дүүрсэн',
  not_found: 'олдсонгүй',
  validation: 'буруу өгөгдөл',
  conflict: 'зөрчил',
};

/**
 * Бөөн ирэлт/явалт: сервер 200 (sync status 'ok' эсвэл хэсэгчилсэн 'conflict') буцаасан ч зарим ажилтан зөрчлөөс бусад
 * шалтгаанаар (дүүрсэн өрөө, олдсонгүй, буруу) бүртгэгдээгүй байж болно. Офлайнд хэрэглэгч үр дүнг харахгүй тул
 * UI-д «rejected» асуудал болгоно: op-ийг зөвхөн унасан ажилтнаар нарийсгана («Дахин илгээх» = зөвхөн тэд).
 */
export function movementFailures(
  op: SyncOp,
  result: unknown,
): { op: SyncOp; error: { code: string; message: string; details?: Record<string, unknown> } } | null {
  if (op.route !== 'POST /api/stays/arrivals' && op.route !== 'POST /api/stays/departures') return null;
  const list = (result as { results?: Array<{ employee_id: number; ok: boolean; reason?: string }> } | undefined)?.results;
  if (!Array.isArray(list)) return null;
  const failed = list.filter((r) => !r.ok && r.reason !== 'conflict');
  if (!failed.length) return null;
  const ids = new Set(failed.map((r) => r.employee_id));
  const employees = op.body.employees.filter((e) => ids.has(e.employee_id));
  if (!employees.length) return null;
  const counts = new Map<string, number>();
  for (const r of failed) counts.set(r.reason ?? 'validation', (counts.get(r.reason ?? 'validation') ?? 0) + 1);
  const why = [...counts].map(([k, n]) => `${MOVEMENT_REASON[k] ?? k} ${n}`).join(', ');
  const allOver = counts.size === 1 && counts.has('over_capacity');
  return {
    op: { ...op, body: { ...op.body, employees } } as SyncOp,
    error: {
      code: allOver ? 'over_capacity' : 'partial',
      message: `${failed.length} ажилтан бүртгэгдсэнгүй (${why}).`,
      details: { failed: failed.map((r) => ({ employee_id: r.employee_id, reason: r.reason ?? null })) },
    },
  };
}
