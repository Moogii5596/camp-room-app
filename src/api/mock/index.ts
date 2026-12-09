/**
 * Mock API — `ApiRoutes`-ийн бүх зам (A05-1). `EXPO_PUBLIC_API_MOCK=1` үед л ачаалагдана.
 * UI шалгалтын хувилбар: URL-д `?mock=empty|error|slow` (sessionStorage-д хадгална, `?mock=` арилгана).
 * Бодит дүрэм L1-д (worker/api, src/domain/rules) — энд UI-д хангалттай ойролцоо.
 */
import { addDays, eachDay, monthRange, nextDeparture, ubToday } from '@/domain/schedule';
import type {
  ApiRoute,
  ApiRoutes,
  BulkMovementResponse,
  ChangeLogDto,
  ConflictItem,
  EmployeeDto,
  IsoDate,
  MovementResult,
  RoomOccupancyDto,
  StayDto,
  WriteResult,
} from '@/domain/types/api';

import { ApiError, ConflictError } from '../errors';
import { DRIVER_TYPES, PAIR, SHIFT_CODES, SHIFT_SCHEDULE, STAY_CODES, getDb, nowIso, type MockDb } from './data';

export interface MockRequest {
  params?: Record<string, string | number>;
  query?: object;
  body?: unknown;
  signal?: AbortSignal;
}

type Scenario = '' | 'empty' | 'error' | 'slow';
function scenario(): Scenario {
  if (typeof window === 'undefined' || !window.location) return '';
  try {
    const sp = new URLSearchParams(window.location.search);
    if (sp.has('mock')) {
      const v = (sp.get('mock') ?? '') as Scenario;
      window.sessionStorage.setItem('mock', v);
      return v;
    }
    return (window.sessionStorage.getItem('mock') ?? '') as Scenario;
  } catch {
    return '';
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    });
  });

// ───────── Туслах ─────────
const ONSITE = new Set(['R', 'R1', 'R2', 'R3']);
const meal = (code: string) => STAY_CODES.find((c) => c.code === code);
const stripZeros = (s: string) => s.replace(/\D/g, '').replace(/^0+/, '');
const label = (e: EmployeeDto) => [e.emp_code, e.surname, e.name].filter(Boolean).join(' ');

function q<T>(req: MockRequest): Partial<T> {
  return (req.query ?? {}) as Partial<T>;
}
function body<T>(req: MockRequest): T {
  if (!req.body || typeof req.body !== 'object') throw new ApiError(400, 'validation', 'Хүсэлтийн бие алга.');
  return req.body as T;
}
function requireDate(v: unknown, field = 'date'): IsoDate {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ApiError(400, 'validation', `${field} буруу.`);
  return v;
}
function emp(db: MockDb, id: unknown): EmployeeDto {
  const e = db.employees.get(Number(id));
  if (!e) throw new ApiError(404, 'not_found', 'Ажилтан олдсонгүй.');
  return e;
}

function stayOn(db: MockDb, id: number, date: IsoDate): StayDto | undefined {
  return db.stays.get(id)?.get(date);
}
/** Тухайн өдрийн өрөө; stay алга бол хамгийн сүүлийн мэдэгдэж буй өрөө. */
function roomOf(db: MockDb, id: number, date: IsoDate): string | null {
  const s = stayOn(db, id, date);
  if (s) return s.room_no;
  let best: StayDto | undefined;
  for (const st of db.stays.get(id)?.values() ?? []) if (st.date <= date && (!best || st.date > best.date)) best = st;
  if (best) return best.room_no;
  for (const st of db.stays.get(id)?.values() ?? []) if (st.room_no) return st.room_no;
  return null;
}
function withRoom(db: MockDb, e: EmployeeDto, date: IsoDate): EmployeeDto {
  return { ...e, current_room_no: roomOf(db, e.id, date) };
}

function log(db: MockDb, entry: Omit<ChangeLogDto, 'id' | 'at' | 'undone' | 'employee_label'>, revert?: () => void): number {
  const e = entry.employee_id ? db.employees.get(entry.employee_id) : undefined;
  const id = db.nextLogId++;
  db.log.push({ ...entry, id, at: nowIso(), undone: false, employee_label: e ? label(e) : null });
  if (revert) db.undo.set(id, revert);
  return id;
}

function setStay(db: MockDb, device: string, empId: number, date: IsoDate, code: string | null, room: string | null | undefined, source: StayDto['source'], ids: number[]) {
  const map = db.stays.get(empId) ?? new Map<IsoDate, StayDto>();
  db.stays.set(empId, map);
  const old = map.get(date);
  if (code === null) {
    if (!old) return;
    map.delete(date);
  } else {
    map.set(date, {
      employee_id: empId,
      date,
      room_no: room === undefined ? (old?.room_no ?? roomOf(db, empId, date)) : room,
      raw_room: old?.raw_room ?? null,
      code,
      source,
      planned: date > ubToday(),
      updated_at: nowIso(),
    });
  }
  if (old?.code === code && (room === undefined || old?.room_no === room)) return;
  ids.push(
    log(
      db,
      { device, source: source === 'гараар' ? 'app' : 'автомат', action: 'stay', employee_id: empId, field: date, old_value: old?.code ?? null, new_value: code, import_id: null },
      () => (old ? map.set(date, old) : map.delete(date)),
    ),
  );
}

function occupancy(db: MockDb, date: IsoDate, shift?: string): RoomOccupancyDto[] {
  const byRoom = new Map<string, Array<{ e: EmployeeDto; code: string }>>();
  for (const e of db.employees.values()) {
    if (!e.active) continue;
    if (shift && e.shift_code !== shift) continue;
    const s = stayOn(db, e.id, date);
    if (!s?.room_no) continue;
    const list = byRoom.get(s.room_no) ?? [];
    list.push({ e, code: s.code });
    byRoom.set(s.room_no, list);
  }
  return [...db.rooms.values()]
    .filter((r) => r.active)
    .map((r) => {
      const occ = byRoom.get(r.room_no) ?? [];
      // Тухайн шөнө байгаа нэг ээлжээр (хос ээлжийн солих шөнө нийлүүлэхгүй); хуваарьгүй нь нэмэгдэнэ
      const counts: Record<string, number> = {};
      let other = 0;
      for (const o of occ) {
        if (!ONSITE.has(o.code)) continue;
        const sh = o.e.shift_code ?? '';
        if (PAIR[sh]) counts[sh] = (counts[sh] ?? 0) + 1;
        else other++;
      }
      const occupied = Math.max(0, ...Object.values(counts)) + other;
      const level: RoomOccupancyDto['level'] = r.under_repair
        ? 'засвартай'
        : occupied > r.room_size
          ? 'хэтэрсэн'
          : occupied === r.room_size
            ? 'дүүрсэн'
            : 'сул';
      return {
        ...r,
        occupied,
        level,
        occupants: occ.map(({ e, code }) => ({ employee_id: e.id, emp_code: e.emp_code, surname: e.surname, name: e.name, shift_code: e.shift_code, code })),
      };
    });
}

function freeBeds(db: MockDb, room_no: string, date: IsoDate): number {
  const r = occupancy(db, date).find((x) => x.room_no === room_no);
  return r ? r.room_size - r.occupied : 0;
}

function writeResult(ids: number[]): WriteResult {
  return { ok: true, change_ids: ids, updated_at: nowIso() };
}

function checkOptimistic(updated_at: string, expected: string | null | undefined, force: boolean | undefined, item: Omit<ConflictItem, 'server_updated_at' | 'server_device'>, db: MockDb) {
  if (force || expected === undefined || expected === null || expected === updated_at) return;
  const last = [...db.log].reverse().find((l) => l.employee_id === item.employee_id);
  throw new ConflictError({
    error: { code: 'conflict', message: 'Өөр төхөөрөмж саяхан өөрчилсөн байна.' },
    conflicts: [{ ...item, server_updated_at: updated_at, server_device: last?.device ?? null }],
  });
}

// ───────── Handlers ─────────
type Handler = (req: MockRequest, db: MockDb) => unknown;

const handlers: { [R in ApiRoute]: Handler } = {
  'GET /api/rooms': (req, db) => {
    const { date = ubToday(), shift_code, block_no } = q<ApiRoutes['GET /api/rooms']['query']>(req);
    let rooms = occupancy(db, date, shift_code || undefined);
    if (block_no) rooms = rooms.filter((r) => r.block_no === block_no);
    const totals = { breakfast: 0, lunch: 0, dinner: 0, bed_night: 0, occupied: 0, capacity: 0 };
    for (const r of rooms) {
      totals.capacity += r.under_repair ? 0 : r.room_size;
      totals.occupied += r.occupied;
      for (const o of r.occupants) {
        const m = meal(o.code);
        if (!m) continue;
        totals.breakfast += m.breakfast;
        totals.lunch += m.lunch;
        totals.dinner += m.dinner;
        totals.bed_night += m.bed_night;
      }
    }
    return { date, rooms, totals };
  },
  'GET /api/rooms/suggest': (req, db) => {
    const { date, employee_id, shift_code, new_hire } = q<ApiRoutes['GET /api/rooms/suggest']['query']>(req);
    const d = requireDate(date);
    const shift = employee_id ? emp(db, employee_id).shift_code : shift_code;
    const isNew = new_hire || shift === 'NEW';
    const rooms = occupancy(db, d)
      .filter((r) => !r.under_repair && r.occupied < r.room_size)
      .filter((r) => (isNew ? r.is_new_hire_room : !r.is_new_hire_room && (r.allowed_shifts.length === 0 || (shift ? r.allowed_shifts.includes(shift) : false))))
      .filter((r) => r.occupant_kind === 'үндсэн' || r.allowed_shifts.includes(shift ?? ''))
      // Хос ээлж (A↔D, B↔C): өөр хосын ээлжийн хүнтэй өрөөг санал болгохгүй
      .filter((r) => !shift || !PAIR[shift] || r.occupants.every((o) => !o.shift_code || !PAIR[o.shift_code] || o.shift_code === shift || o.shift_code === PAIR[shift]))
      .map((r) => ({ room_no: r.room_no, free_beds: r.room_size - r.occupied, block_no: r.block_no }))
      .sort((a, b) => b.free_beds - a.free_beds)
      .slice(0, 12);
    return { rooms };
  },
  'GET /api/rooms/:room_no': (req, db) => {
    const { date = ubToday() } = q<{ date: IsoDate }>(req);
    const room = occupancy(db, date).find((r) => r.room_no === String(req.params?.room_no));
    if (!room) throw new ApiError(404, 'not_found', 'Өрөө олдсонгүй.');
    return { room };
  },
  'PATCH /api/rooms/:room_no': (req, db) => {
    const b = body<ApiRoutes['PATCH /api/rooms/:room_no']['body']>(req);
    const room = db.rooms.get(String(req.params?.room_no));
    if (!room) throw new ApiError(404, 'not_found', 'Өрөө олдсонгүй.');
    checkOptimistic(room.updated_at, b.expected_updated_at, b.force, { room_no: room.room_no, field: 'room', server_value: null, your_value: null }, db);
    const ids: number[] = [];
    const before = { ...room };
    for (const k of ['room_size', 'allowed_shifts', 'under_repair', 'occupant_kind', 'company', 'is_new_hire_room', 'active'] as const) {
      if (b[k] === undefined) continue;
      ids.push(log(db, { device: b.device, source: 'app', action: 'room', employee_id: null, field: `${room.room_no}.${k}`, old_value: String(room[k]), new_value: String(b[k]), import_id: null }, () => Object.assign(room, before)));
      (room as unknown as Record<string, unknown>)[k] = b[k];
    }
    room.updated_at = nowIso();
    return { ...writeResult(ids), room };
  },

  'GET /api/employees': (req, db) => {
    const { q: text, room_no, shift_code, active, date = ubToday(), limit = 50, cursor } = q<ApiRoutes['GET /api/employees']['query']>(req);
    const t = (text ?? '').trim().toLowerCase();
    const tDigits = stripZeros(t);
    let list = [...db.employees.values()].map((e) => withRoom(db, e, date));
    if (active !== undefined) list = list.filter((e) => e.active === (String(active) === 'true'));
    if (shift_code) list = list.filter((e) => e.shift_code === shift_code);
    if (room_no) list = list.filter((e) => e.current_room_no === room_no);
    if (t)
      list = list.filter(
        (e) =>
          e.surname.toLowerCase().includes(t) ||
          e.name.toLowerCase().includes(t) ||
          `${e.surname} ${e.name}`.toLowerCase().includes(t) ||
          (e.current_room_no ?? '').includes(t) ||
          (e.raw_id ?? '').toLowerCase().includes(t) ||
          (!!tDigits && /^\d+$/.test(t) && !!e.emp_code && stripZeros(e.emp_code).includes(tDigits)),
      );
    const start = Number(cursor ?? 0);
    const n = Math.min(Number(limit) || 50, 200);
    const items = list.slice(start, start + n);
    return { items, next_cursor: start + n < list.length ? String(start + n) : null };
  },
  'POST /api/employees': (req, db) => {
    const b = body<ApiRoutes['POST /api/employees']['body']>(req);
    if (!b.name?.trim()) throw new ApiError(400, 'validation', 'Нэр заавал.');
    const id = db.nextEmpId++;
    const employee: EmployeeDto = {
      id,
      emp_code: b.emp_code?.trim() || null,
      raw_id: null,
      surname: b.surname?.trim() ?? '',
      name: b.name.trim(),
      job_position: b.job_position ?? null,
      shift_code: b.shift_code ?? null,
      phone: b.phone ?? null,
      department: b.department ?? null,
      active: true,
      updated_at: nowIso(),
    };
    db.employees.set(id, employee);
    db.stays.set(id, new Map());
    const ids = [log(db, { device: b.device, source: 'app', action: 'create', employee_id: id, field: null, old_value: null, new_value: label(employee), import_id: null }, () => db.employees.delete(id))];
    return { ...writeResult(ids), employee };
  },
  'POST /api/employees/lookup': (req, db) => {
    const { tokens } = body<ApiRoutes['POST /api/employees/lookup']['body']>(req);
    const found: Array<{ token: string; employee: EmployeeDto }> = [];
    const not_found: string[] = [];
    const ambiguous: Array<{ token: string; candidates: EmployeeDto[] }> = [];
    const all = [...db.employees.values()];
    for (const raw of tokens ?? []) {
      const token = raw.trim();
      if (!token) continue;
      const digits = stripZeros(token);
      const hits = /\d/.test(token)
        ? all.filter((e) => e.emp_code && stripZeros(e.emp_code) === digits)
        : all.filter((e) => `${e.surname} ${e.name}`.toLowerCase() === token.toLowerCase() || e.name.toLowerCase() === token.toLowerCase());
      const today = ubToday();
      if (hits.length === 1) found.push({ token, employee: withRoom(db, hits[0], today) });
      else if (hits.length > 1) ambiguous.push({ token, candidates: hits.map((e) => withRoom(db, e, today)) });
      else not_found.push(token);
    }
    return { found, not_found, ambiguous };
  },
  'GET /api/employees/unassigned': (req, db) => {
    const date = requireDate(q<{ date: IsoDate }>(req).date);
    const employees = [...db.employees.values()]
      .filter((e) => e.active)
      .map((e) => withRoom(db, e, date))
      .filter((e) => !e.current_room_no && (stayOn(db, e.id, date) || e.shift_code === 'NEW' || !db.stays.get(e.id)?.size));
    return { employees };
  },
  'GET /api/employees/:id': (req, db) => ({ employee: withRoom(db, emp(db, req.params?.id), ubToday()) }),
  'PATCH /api/employees/:id': (req, db) => {
    const b = body<ApiRoutes['PATCH /api/employees/:id']['body']>(req);
    const e = emp(db, req.params?.id);
    checkOptimistic(e.updated_at, b.expected_updated_at, b.force, { employee_id: e.id, field: 'employee', server_value: label(e), your_value: null }, db);
    const before = { ...e };
    const ids: number[] = [];
    for (const k of ['emp_code', 'surname', 'name', 'job_position', 'shift_code', 'phone', 'department', 'active'] as const) {
      if (b[k] === undefined || b[k] === e[k]) continue;
      ids.push(log(db, { device: b.device, source: 'app', action: 'employee', employee_id: e.id, field: k, old_value: e[k] === null ? null : String(e[k]), new_value: b[k] === null ? null : String(b[k]), import_id: null }, () => Object.assign(e, before)));
      (e as unknown as Record<string, unknown>)[k] = b[k];
    }
    e.updated_at = nowIso();
    return { ...writeResult(ids), employee: withRoom(db, e, ubToday()) };
  },
  'GET /api/contractors': (req, db) => {
    const date = requireDate(q<{ date: IsoDate }>(req).date);
    const groups = new Map<string, { company: string; employees: EmployeeDto[]; rooms: Set<string> }>();
    for (const e of db.employees.values()) {
      if (!e.active || (e.shift_code !== 'W' && e.shift_code !== 'S')) continue;
      const room = roomOf(db, e.id, date);
      const company = (room && db.rooms.get(room)?.company) || (e.shift_code === 'W' ? 'Дугуйн компани' : 'Харуул');
      const g = groups.get(company) ?? { company, employees: [], rooms: new Set<string>() };
      g.employees.push({ ...e, current_room_no: room });
      if (room) g.rooms.add(room);
      groups.set(company, g);
    }
    return { companies: [...groups.values()].map((g) => ({ ...g, rooms: [...g.rooms].sort() })) };
  },

  'GET /api/employees/:id/stays': (req, db) => {
    const e = emp(db, req.params?.id);
    const { month } = q<{ month: string }>(req);
    if (!month || !/^\d{4}-\d{2}$/.test(month)) throw new ApiError(400, 'validation', 'month буруу.');
    const { from, to } = monthRange(month);
    const stays = [...(db.stays.get(e.id)?.values() ?? [])].filter((s) => s.date >= from && s.date <= to).sort((a, b) => a.date.localeCompare(b.date));
    const totals = { breakfast: 0, lunch: 0, dinner: 0, bed_night: 0, by_code: {} as Record<string, number> };
    for (const s of stays) {
      totals.by_code[s.code] = (totals.by_code[s.code] ?? 0) + 1;
      const m = meal(s.code);
      if (!m) continue;
      totals.breakfast += m.breakfast;
      totals.lunch += m.lunch;
      totals.dinner += m.dinner;
      totals.bed_night += m.bed_night;
    }
    return { employee: withRoom(db, e, ubToday()), stays, totals };
  },
  'PUT /api/employees/:id/stays': (req, db) => {
    const b = body<ApiRoutes['PUT /api/employees/:id/stays']['body']>(req);
    const e = emp(db, req.params?.id);
    for (const d of b.days) {
      const s = stayOn(db, e.id, d.date);
      if (s && !b.force && d.expected_updated_at !== undefined && d.expected_updated_at !== s.updated_at)
        checkOptimistic(s.updated_at, d.expected_updated_at, false, { employee_id: e.id, date: d.date, field: 'code', server_value: s.code, your_value: d.code }, db);
      if (d.code && !meal(d.code)) throw new ApiError(400, 'validation', `Код танигдахгүй: ${d.code}`);
    }
    const ids: number[] = [];
    for (const d of b.days) setStay(db, b.device, e.id, d.date, d.code, d.room_no, 'гараар', ids);
    const dates = new Set(b.days.map((d) => d.date));
    return { ...writeResult(ids), stays: [...(db.stays.get(e.id)?.values() ?? [])].filter((s) => dates.has(s.date)) };
  },
  'POST /api/stays/arrivals': (req, db): BulkMovementResponse => {
    const b = body<ApiRoutes['POST /api/stays/arrivals']['body']>(req);
    const date = requireDate(b.date);
    const ids: number[] = [];
    const results: MovementResult[] = [];
    const warnings: BulkMovementResponse['warnings'] = [];
    for (const m of b.employees) {
      const e = db.employees.get(m.employee_id);
      if (!e) {
        results.push({ employee_id: m.employee_id, ok: false, reason: 'not_found' });
        continue;
      }
      const room = m.room_no === undefined ? roomOf(db, e.id, date) : m.room_no;
      if (room) {
        const r = occupancy(db, date).find((x) => x.room_no === room);
        if (r && r.occupied >= r.room_size) {
          if (!b.allow_over_capacity) {
            results.push({ employee_id: e.id, ok: false, reason: 'over_capacity' });
            warnings.push({ room_no: room, occupied: r.occupied, capacity: r.room_size });
            continue;
          }
          warnings.push({ room_no: room, occupied: r.occupied + 1, capacity: r.room_size });
        }
      }
      const before = ids.length;
      const sch = SHIFT_SCHEDULE.find((s) => s.shift_code === e.shift_code);
      const until = sch ? addDays(nextDeparture(sch, date), -1) : addDays(date, 13);
      setStay(db, b.device, e.id, date, m.code ?? b.code, room, 'гараар', ids);
      for (const d of eachDay(addDays(date, 1), until)) {
        if (stayOn(db, e.id, d)?.source === 'гараар') continue;
        setStay(db, b.device, e.id, d, 'R', room, 'автомат', ids);
      }
      results.push({ employee_id: e.id, ok: true, stays_written: ids.length - before });
    }
    return { ...writeResult(ids), results, warnings };
  },
  'POST /api/stays/departures': (req, db): BulkMovementResponse => {
    const b = body<ApiRoutes['POST /api/stays/departures']['body']>(req);
    const date = requireDate(b.date);
    const ids: number[] = [];
    const results: MovementResult[] = [];
    for (const m of b.employees) {
      const e = db.employees.get(m.employee_id);
      if (!e) {
        results.push({ employee_id: m.employee_id, ok: false, reason: 'not_found' });
        continue;
      }
      const before = ids.length;
      setStay(db, b.device, e.id, date, m.code ?? b.code, undefined, 'гараар', ids);
      for (const s of [...(db.stays.get(e.id)?.values() ?? [])]) {
        if (s.date > date && s.source !== 'гараар') setStay(db, b.device, e.id, s.date, null, undefined, 'автомат', ids);
      }
      results.push({ employee_id: e.id, ok: true, stays_written: ids.length - before });
    }
    return { ...writeResult(ids), results, warnings: [] };
  },
  'POST /api/stays/room-move': (req, db) => {
    const b = body<ApiRoutes['POST /api/stays/room-move']['body']>(req);
    const e = emp(db, b.employee_id);
    const from = requireDate(b.from_date, 'from_date');
    const target = db.rooms.get(b.new_room_no);
    if (!target) throw new ApiError(404, 'not_found', `${b.new_room_no} өрөө олдсонгүй.`);
    checkOptimistic(e.updated_at, b.expected_updated_at, b.force, { employee_id: e.id, field: 'room_no', server_value: roomOf(db, e.id, from), your_value: b.new_room_no }, db);
    const free = freeBeds(db, target.room_no, from);
    const warning = free <= 0 ? { room_no: target.room_no, occupied: target.room_size - free + 1, capacity: target.room_size } : undefined;
    if (warning && !b.allow_over_capacity) throw new ApiError(422, 'over_capacity', `${target.room_no} өрөө дүүрсэн (${target.room_size - free}/${target.room_size}).`, warning);
    const ids: number[] = [];
    let changed = 0;
    const stays = db.stays.get(e.id) ?? new Map<IsoDate, StayDto>();
    db.stays.set(e.id, stays);
    for (const s of [...stays.values()]) {
      if (s.date < from || s.room_no === target.room_no) continue;
      const old = { ...s };
      stays.set(s.date, { ...s, room_no: target.room_no, updated_at: nowIso() });
      changed++;
      ids.push(log(db, { device: b.device, source: 'app', action: 'room_move', employee_id: e.id, field: `room_no ${s.date}`, old_value: old.room_no, new_value: target.room_no, import_id: null }, () => stays.set(old.date, old)));
    }
    if (changed === 0) {
      setStay(db, b.device, e.id, from, stays.get(from)?.code ?? 'R', target.room_no, 'гараар', ids);
      changed = 1;
    }
    e.updated_at = nowIso();
    return { ...writeResult(ids), stays_changed: changed, warning };
  },

  'POST /api/import/dry-run': () => {
    throw new ApiError(400, 'validation', 'Mock горимд импорт алга (A02-3 бэлэн болтол).');
  },
  'POST /api/import/commit': () => {
    throw new ApiError(400, 'validation', 'Mock горимд импорт алга (A02-3 бэлэн болтол).');
  },
  'POST /api/import/overtime-decisions': (req, db) => {
    const b = body<ApiRoutes['POST /api/import/overtime-decisions']['body']>(req);
    const ids: number[] = [];
    for (const d of b.decisions) {
      const e = emp(db, d.employee_id);
      db.decided.add(e.id);
      // Гэрээнд огноо алга (leave) → сүүлийн сунгасан R-ийн дараагийн өдөр явна; үгүй бол өнөөдөр
      const lastExt = [...(db.stays.get(e.id)?.values() ?? [])].filter((s) => s.source === 'ээлж солилцоо' && s.code === 'R').map((s) => s.date).sort().pop();
      const today = lastExt && lastExt >= ubToday() ? addDays(lastExt, -1) : ubToday();
      if (d.decision === 'leave') {
        setStay(db, b.device, e.id, addDays(today, 1), 'D1', undefined, 'гараар', ids);
        for (const s of [...(db.stays.get(e.id)?.values() ?? [])]) if (s.date > addDays(today, 1) && s.source !== 'гараар') setStay(db, b.device, e.id, s.date, null, undefined, 'автомат', ids);
      } else {
        const until = d.until ?? addDays(today, 7);
        for (const day of eachDay(today, addDays(until, -1))) setStay(db, b.device, e.id, day, 'R', undefined, 'ээлж солилцоо', ids);
        setStay(db, b.device, e.id, until, 'D1', undefined, 'ээлж солилцоо', ids);
      }
    }
    return writeResult(ids);
  },
  'POST /api/import/drivers': (req, db) => {
    const b = body<ApiRoutes['POST /api/import/drivers']['body']>(req);
    const ids: number[] = [];
    for (const c of b.counts) {
      const t = DRIVER_TYPES.find((x) => x.id === c.driver_type_id);
      if (!t) throw new ApiError(400, 'validation', 'Жолоочийн төрөл буруу.');
      for (let i = 1; i <= c.count; i++) {
        let e = [...db.employees.values()].find((x) => x.shift_code === 'BUS' && x.name === `${t.label} ${i}`);
        if (!e) {
          const id = db.nextEmpId++;
          e = { id, emp_code: null, raw_id: null, surname: '', name: `${t.label} ${i}`, job_position: 'Жолооч', shift_code: 'BUS', phone: null, department: null, active: true, updated_at: nowIso() };
          db.employees.set(id, e);
        }
        setStay(db, b.device, e.id, b.date, 'R1', t.room_no, 'гараар', ids);
        setStay(db, b.device, e.id, addDays(b.date, 1), 'D1', t.room_no, 'гараар', ids);
      }
    }
    return writeResult(ids);
  },
  'GET /api/imports': (_req, db) => ({ imports: db.imports }),

  'GET /api/shift-day': (req, db) => {
    const date = requireDate(q<{ date: IsoDate }>(req).date);
    const tomorrow = addDays(date, 1);
    const all = [...db.employees.values()].filter((e) => e.active && e.shift_code !== 'BUS');
    const arriving_today = all.filter((e) => /^R[123]$/.test(stayOn(db, e.id, date)?.code ?? '')).map((e) => withRoom(db, e, date));
    const leaving_tomorrow = all.filter((e) => /^D[123]$/.test(stayOn(db, e.id, tomorrow)?.code ?? '')).map((e) => withRoom(db, e, date));
    const extended = all
      .filter((e) => {
        const st = [...(db.stays.get(e.id)?.values() ?? [])];
        const ext = st.some((s) => s.date <= date && s.date >= addDays(date, -7) && s.source === 'ээлж солилцоо');
        const decided = st.some((s) => s.date >= date && s.source === 'гараар' && /^D[123]$/.test(s.code));
        return ext && !decided && !db.decided.has(e.id);
      })
      .map((e) => withRoom(db, e, date));
    const drivers = DRIVER_TYPES.map((t) => ({
      driver_type: t,
      count: [...db.employees.values()].filter((e) => e.shift_code === 'BUS' && stayOn(db, e.id, date)?.code === 'R1' && stayOn(db, e.id, date)?.room_no === t.room_no).length,
    }));
    const unassigned = (handlers['GET /api/employees/unassigned']({ query: { date } }, db) as { employees: EmployeeDto[] }).employees;
    const leavingRooms = new Set(leaving_tomorrow.map((e) => e.current_room_no).filter((r): r is string => !!r));
    const freed_rooms = [...leavingRooms].map((room_no) => ({ room_no, free_beds: freeBeds(db, room_no, addDays(date, 1)) })).sort((a, b) => a.room_no.localeCompare(b.room_no));
    return { date, arriving_today, leaving_tomorrow, extended, drivers, unassigned, freed_rooms };
  },

  'GET /api/history': (req, db) => {
    const { from, to, employee_id, import_id, source, limit = 50, cursor } = q<ApiRoutes['GET /api/history']['query']>(req);
    let list = [...db.log].reverse();
    if (from) list = list.filter((l) => l.at.slice(0, 10) >= from);
    if (to) list = list.filter((l) => l.at.slice(0, 10) <= to);
    if (employee_id) list = list.filter((l) => l.employee_id === Number(employee_id));
    if (import_id) list = list.filter((l) => l.import_id === Number(import_id));
    if (source) list = list.filter((l) => l.source === source);
    const start = Number(cursor ?? 0);
    const n = Math.min(Number(limit) || 50, 200);
    return { items: list.slice(start, start + n), next_cursor: start + n < list.length ? String(start + n) : null };
  },
  'POST /api/undo': (req, db) => {
    const b = body<ApiRoutes['POST /api/undo']['body']>(req);
    const targets = b.change_id ? db.log.filter((l) => l.id === b.change_id) : db.log.filter((l) => l.import_id === b.import_id);
    if (targets.length === 0) throw new ApiError(404, 'not_found', 'Буцаах өөрчлөлт олдсонгүй.');
    let reverted = 0;
    for (const t of [...targets].reverse()) {
      if (t.undone) continue;
      db.undo.get(t.id)?.();
      t.undone = true;
      reverted++;
    }
    const ids = [log(db, { device: b.device, source: 'app', action: 'undo', employee_id: targets[0].employee_id, field: null, old_value: String(targets[0].id), new_value: null, import_id: b.import_id ?? null })];
    return { ...writeResult(ids), reverted };
  },

  'GET /api/settings': (_req, db) => ({
    shift_codes: SHIFT_CODES,
    shift_schedule: SHIFT_SCHEDULE,
    stay_codes: STAY_CODES,
    driver_types: DRIVER_TYPES,
    new_hire_rooms: [...db.rooms.values()].filter((r) => r.is_new_hire_room).map((r) => r.room_no),
  }),
  'PUT /api/settings/shift-schedule/:shift_code': (req, db) => {
    const b = body<ApiRoutes['PUT /api/settings/shift-schedule/:shift_code']['body']>(req);
    const s = SHIFT_SCHEDULE.find((x) => x.shift_code === String(req.params?.shift_code));
    if (!s) throw new ApiError(404, 'not_found', 'Ээлж олдсонгүй.');
    Object.assign(s, { anchor_in_date: b.anchor_in_date, cycle_days: b.cycle_days, onsite_days: b.onsite_days });
    return writeResult([log(db, { device: b.device, source: 'app', action: 'settings', employee_id: null, field: `shift_schedule.${s.shift_code}`, old_value: null, new_value: b.anchor_in_date, import_id: null })]);
  },
  'PUT /api/settings/shift-codes/:code': (req, db) => {
    const b = body<ApiRoutes['PUT /api/settings/shift-codes/:code']['body']>(req);
    const s = SHIFT_CODES.find((x) => x.code === String(req.params?.code));
    if (!s) throw new ApiError(404, 'not_found', 'Код олдсонгүй.');
    const { device, ...rest } = b;
    Object.assign(s, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)));
    return writeResult([log(db, { device, source: 'app', action: 'settings', employee_id: null, field: `shift_codes.${s.code}`, old_value: null, new_value: JSON.stringify(rest), import_id: null })]);
  },
  'PUT /api/settings/stay-codes/:code': (req, db) => {
    const b = body<ApiRoutes['PUT /api/settings/stay-codes/:code']['body']>(req);
    const s = STAY_CODES.find((x) => x.code === String(req.params?.code));
    if (!s) throw new ApiError(404, 'not_found', 'Код олдсонгүй.');
    const { device, ...rest } = b;
    Object.assign(s, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)));
    return writeResult([log(db, { device, source: 'app', action: 'settings', employee_id: null, field: `stay_codes.${s.code}`, old_value: null, new_value: JSON.stringify(rest), import_id: null })]);
  },
  'PUT /api/settings/driver-types/:id': (req, db) => {
    const b = body<ApiRoutes['PUT /api/settings/driver-types/:id']['body']>(req);
    const s = DRIVER_TYPES.find((x) => x.id === Number(req.params?.id));
    if (!s) throw new ApiError(404, 'not_found', 'Төрөл олдсонгүй.');
    const { device, ...rest } = b;
    Object.assign(s, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)));
    return writeResult([log(db, { device, source: 'app', action: 'settings', employee_id: null, field: `driver_types.${s.id}`, old_value: null, new_value: JSON.stringify(rest), import_id: null })]);
  },

  'GET /api/reports/attendance': (req, db) => {
    const { month } = q<{ month: string }>(req);
    if (!month) throw new ApiError(400, 'validation', 'month заавал.');
    const { from, to } = monthRange(month);
    const rows = [...db.employees.values()].map((e) => {
      const stays = [...(db.stays.get(e.id)?.values() ?? [])].filter((s) => s.date >= from && s.date <= to);
      const days: Record<IsoDate, string> = {};
      const code_counts: Record<string, number> = {};
      let bed_nights = 0,
        breakfast = 0,
        lunch = 0,
        dinner = 0;
      for (const s of stays) {
        days[s.date] = s.code;
        code_counts[s.code] = (code_counts[s.code] ?? 0) + 1;
        const m = meal(s.code);
        if (!m) continue;
        bed_nights += m.bed_night;
        breakfast += m.breakfast;
        lunch += m.lunch;
        dinner += m.dinner;
      }
      return { room_no: roomOf(db, e.id, from), shift_code: e.shift_code, emp_code: e.emp_code, surname: e.surname, name: e.name, job_position: e.job_position, days, code_counts, bed_nights, breakfast, lunch, dinner };
    });
    return { month, rows };
  },
  'GET /api/reports/changes': (req, db) => {
    const { from, to } = q<{ from: IsoDate; to: IsoDate }>(req);
    const f = requireDate(from, 'from');
    const t = requireDate(to, 'to');
    return { from: f, to: t, rows: db.log.filter((l) => l.at.slice(0, 10) >= f && l.at.slice(0, 10) <= t) };
  },
  'GET /api/reports/summary': (req, db) => {
    const { from, to } = q<{ from: IsoDate; to: IsoDate }>(req);
    const f = requireDate(from, 'from');
    const t = requireDate(to, 'to');
    if (t < f) throw new ApiError(400, 'validation', 'Дуусах огноо эхлэхээс өмнө байна.');
    const totals = { bed_nights: 0, breakfast: 0, lunch: 0, dinner: 0 };
    const days = eachDay(f, t).map((date) => {
      const code_counts: Record<string, number> = {};
      const shift_counts: Record<string, number> = {};
      let bed_nights = 0,
        breakfast = 0,
        lunch = 0,
        dinner = 0;
      for (const e of db.employees.values()) {
        const s = stayOn(db, e.id, date);
        if (!s) continue;
        code_counts[s.code] = (code_counts[s.code] ?? 0) + 1;
        const sh = e.shift_code ?? '—';
        shift_counts[sh] = (shift_counts[sh] ?? 0) + 1;
        const m = meal(s.code);
        if (!m) continue;
        bed_nights += m.bed_night;
        breakfast += m.breakfast;
        lunch += m.lunch;
        dinner += m.dinner;
      }
      totals.bed_nights += bed_nights;
      totals.breakfast += breakfast;
      totals.lunch += lunch;
      totals.dinner += dinner;
      return { date, code_counts, shift_counts, bed_nights, breakfast, lunch, dinner };
    });
    return { from: f, to: t, days, totals };
  },

  'POST /api/sync': () => {
    throw new ApiError(400, 'validation', 'Mock горимд синк алга (A08-2).');
  },
};

const EMPTY: Partial<Record<ApiRoute, unknown>> = {
  'GET /api/rooms': { date: ubToday(), rooms: [], totals: { breakfast: 0, lunch: 0, dinner: 0, bed_night: 0, occupied: 0, capacity: 0 } },
  'GET /api/employees': { items: [], next_cursor: null },
  'GET /api/employees/unassigned': { employees: [] },
  'GET /api/contractors': { companies: [] },
  'GET /api/history': { items: [], next_cursor: null },
  'GET /api/imports': { imports: [] },
  'GET /api/rooms/suggest': { rooms: [] },
  'GET /api/shift-day': { date: ubToday(), arriving_today: [], leaving_tomorrow: [], extended: [], drivers: [], unassigned: [], freed_rooms: [] },
};

export async function handleMock(route: ApiRoute, req: MockRequest): Promise<unknown> {
  const sc = scenario();
  await sleep(sc === 'slow' ? 2500 : 200, req.signal);
  const isRead = route.startsWith('GET ');
  if (sc === 'error' && isRead) throw new ApiError(500, 'internal', 'Серверийн алдаа (mock).');
  if (sc === 'empty' && isRead && route in EMPTY) {
    const v = EMPTY[route] as Record<string, unknown>;
    const date = (req.query as { date?: string } | undefined)?.date;
    return date && 'date' in v ? { ...v, date } : v;
  }
  const res = handlers[route](req, getDb());
  return JSON.parse(JSON.stringify(res));
}
