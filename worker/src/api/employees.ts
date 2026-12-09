// A04-2: ажилтан — ухаалаг хайлт, олон ID буулгаж олох, өрөөгүй, нэмэх/засах, туслан гүйцэтгэгч (PRD §6 #3, #4, #7; §6.2).
import type {
  ContractorsResponse,
  CreateEmployeeRequest,
  CreateEmployeeResponse,
  EmployeeDto,
  GetEmployeeResponse,
  ListEmployeesResponse,
  LookupEmployeesRequest,
  LookupEmployeesResponse,
  UnassignedResponse,
  UpdateEmployeeRequest,
  UpdateEmployeeResponse,
} from '../../../src/domain/types/api';
import type { EmployeeRow } from '../../../src/domain/types/db';
import { cleanText, empCodeKey, normalizeEmpCode, normalizeShiftCode } from '../../../src/domain/import/normalize';
import { addDays, ubToday } from '../../../src/domain/schedule/dates';
import { all, employeeDto, first, staleCheck, throwConflicts } from './data';
import { deviceOf, invalid, notFound, optBool, optNullableString, q, reqInt } from './http';
import type { RouteDef } from './router';
import { Tx } from './write';

export type EmployeeWithRoom = EmployeeRow & { current_room_no: string | null };

/** «Одоогийн өрөө»-г хайх хугацаа: date-ээс өмнөх хэдэн хоногийн stays (амралтын 14 хоногийг багтаана) */
const ROOM_LOOKBACK_DAYS = 60;

/**
 * Ажилтан + тухайн өдрийн өрөө (тэр өдрийн stays, үгүй бол өмнөх хамгийн ойрын мөр). `where` нь e.* дээр;
 * ?1 = date, ?2 = date-60; бусад параметр ?3-аас.
 */
export const employeesWithRoomSql = (where = '1') => `
  SELECT e.*, (SELECT s.room_no FROM stays s WHERE s.employee_id = e.id AND s.date BETWEEN ?2 AND ?1
               ORDER BY s.date DESC LIMIT 1) AS current_room_no
  FROM employees e WHERE ${where}`;

export const loadEmployeesWithRoom = (db: D1Database, date: string, where = '1', ...binds: unknown[]) =>
  all<EmployeeWithRoom>(db, employeesWithRoomSql(where), date, addDays(date, -ROOM_LOOKBACK_DAYS), ...binds);

// ── Ухаалаг хайлт (цэвэр) ──

export interface ParsedSearch {
  /** Цифртэй үг: ID-ийн хэсэг (эхний тэггүй) */
  digits: string[];
  /** Текст үг (жижиг үсгээр) */
  words: string[];
}

const lower = (s: string | null | undefined) => (s ?? '').toLowerCase();

export function parseSearch(qs: string | null | undefined): ParsedSearch {
  const out: ParsedSearch = { digits: [], words: [] };
  for (const tok of (qs ?? '').split(/[\s,;]+/)) {
    if (!tok) continue;
    // ID хэлбэр (цифр, 1–2 үсгийн угтвартай: S18408) → ID; бусад (NEW10.28, нэр) → текст
    const code = normalizeEmpCode(tok).emp_code;
    const k = code ? empCodeKey(code) : null;
    if (k) out.digits.push(k);
    else out.words.push(lower(tok));
  }
  return out;
}

/**
 * Үг бүр (ямар ч дараалалд) таарна: цифртэй үг → ID-ийн хэсэг (эхний тэггүй) эсвэл өрөөний дугаар яг;
 * текст үг → овог/нэр/raw_id-ийн хэсэг (том жижиг үсэг хамаарахгүй).
 */
export function matchesSearch(
  e: Pick<EmployeeRow, 'emp_code' | 'raw_id' | 'surname' | 'name'> & { current_room_no?: string | null },
  s: ParsedSearch,
): boolean {
  const code = empCodeKey(e.emp_code) ?? '';
  const raw = lower(e.raw_id);
  for (const d of s.digits) {
    if (!(code.includes(d) || (e.current_room_no != null && e.current_room_no === d) || raw.includes(d))) return false;
  }
  const hay = [lower(e.surname), lower(e.name), raw];
  for (const w of s.words) if (!hay.some((h) => h.includes(w))) return false;
  return true;
}

/** Эрэмбэ: ID яг таарсан → овог, нэр */
export function searchRank(e: Pick<EmployeeRow, 'emp_code'>, s: ParsedSearch): number {
  const code = empCodeKey(e.emp_code);
  if (code && s.digits.includes(code)) return 0;
  if (code && s.digits.some((d) => code.startsWith(d))) return 1;
  return 2;
}

// ── Шүүлтүүр (цэвэр): room_no / no_room / no_id / no_shift (PRD §2.4). undefined = шүүхгүй, false = эсрэгээр. ──

export interface EmployeeFilters {
  room_no?: string;
  no_room?: boolean;
  no_id?: boolean;
  no_shift?: boolean;
}

const isNull = (v: string | null | undefined) => v === null || v === undefined || v === '';

export function matchesFilters(
  e: Pick<EmployeeRow, 'emp_code' | 'shift_code'> & { current_room_no: string | null },
  f: EmployeeFilters,
): boolean {
  if (f.room_no && e.current_room_no !== f.room_no) return false;
  if (f.no_room !== undefined && isNull(e.current_room_no) !== f.no_room) return false;
  if (f.no_id !== undefined && isNull(e.emp_code) !== f.no_id) return false;
  if (f.no_shift !== undefined && isNull(e.shift_code) !== f.no_shift) return false;
  return true;
}

// ── Олон мөр буулгаж олох (цэвэр) ──

export type LookupMatch<T> = { kind: 'found'; employee: T } | { kind: 'not_found' } | { kind: 'ambiguous'; candidates: T[] };

/**
 * Нэг мөр: цифртэй → ID (эхний тэггүй, яг); үгүй бол «овог нэр» (аль ч дараалал) эсвэл ганц «нэр».
 * Олон таарвал идэвхтэй нь ганц бол түүнийг авна.
 */
export function lookupToken<T extends Pick<EmployeeRow, 'emp_code' | 'surname' | 'name' | 'active'>>(
  token: string,
  employees: readonly T[],
): LookupMatch<T> {
  const t = cleanText(token);
  if (!t) return { kind: 'not_found' };
  let hits: T[];
  if (/\d/.test(t)) {
    const k = empCodeKey(t);
    hits = k ? employees.filter((e) => empCodeKey(e.emp_code) === k) : [];
  } else {
    const words = lower(t).split(' ');
    hits = employees.filter((e) => {
      const sn = lower(cleanText(e.surname));
      const nm = lower(cleanText(e.name));
      if (words.length === 1) return nm === words[0];
      const full = words.join(' ');
      return `${sn} ${nm}` === full || `${nm} ${sn}` === full;
    });
  }
  if (hits.length > 1) {
    const act = hits.filter((e) => e.active);
    if (act.length === 1) hits = act;
  }
  if (!hits.length) return { kind: 'not_found' };
  if (hits.length === 1) return { kind: 'found', employee: hits[0] };
  return { kind: 'ambiguous', candidates: hits };
}

// ── Handler-ууд ──

const dateOr = (sp: URLSearchParams) => q.date(sp, 'date') ?? ubToday();
const parseId = (v: string) => reqInt(v, 'id', 1);

async function listEmployees(db: D1Database, sp: URLSearchParams): Promise<ListEmployeesResponse> {
  const date = dateOr(sp);
  const search = parseSearch(q.str(sp, 'q'));
  const room = q.str(sp, 'room_no');
  const shift = normalizeShiftCode(q.str(sp, 'shift_code'));
  const active = q.bool(sp, 'active');
  const filters: EmployeeFilters = {
    room_no: room,
    no_room: q.bool(sp, 'no_room'),
    no_id: q.bool(sp, 'no_id'),
    no_shift: q.bool(sp, 'no_shift'),
  };
  const limit = q.int(sp, 'limit', 1, 200) ?? 50;
  const cursor = q.str(sp, 'cursor');
  const offset = cursor ? reqInt(cursor, 'cursor', 0) : 0;

  const list = await loadEmployeesWithRoom(
    db,
    date,
    '(?3 IS NULL OR e.shift_code = ?3) AND (?4 IS NULL OR e.active = ?4)',
    shift ?? null,
    active === undefined ? null : active ? 1 : 0,
  );
  const hits = list
    .filter((e) => matchesFilters(e, filters) && matchesSearch(e, search))
    .map((e) => ({ e, r: searchRank(e, search) }))
    .sort(
      (a, b) =>
        a.r - b.r ||
        Number(b.e.active) - Number(a.e.active) ||
        lower(a.e.surname).localeCompare(lower(b.e.surname)) ||
        lower(a.e.name).localeCompare(lower(b.e.name)) ||
        a.e.id - b.e.id,
    );
  const page = hits.slice(offset, offset + limit).map((x) => employeeDto(x.e));
  return { items: page, next_cursor: offset + limit < hits.length ? String(offset + limit) : null };
}

async function lookup(db: D1Database, body: LookupEmployeesRequest): Promise<LookupEmployeesResponse> {
  if (!Array.isArray(body.tokens)) throw invalid('tokens: жагсаалт байна.');
  if (body.tokens.length > 2000) throw invalid('tokens хэт олон (≤2000).');
  const employees = await loadEmployeesWithRoom(db, ubToday());
  const out: LookupEmployeesResponse = { found: [], not_found: [], ambiguous: [] };
  for (const raw of body.tokens) {
    if (typeof raw !== 'string') throw invalid('tokens: текст байна.');
    const token = cleanText(raw);
    if (!token) continue;
    const m = lookupToken(token, employees);
    if (m.kind === 'found') out.found.push({ token, employee: employeeDto(m.employee) });
    else if (m.kind === 'ambiguous') out.ambiguous.push({ token, candidates: m.candidates.map(employeeDto) });
    else out.not_found.push(token);
  }
  return out;
}

async function unassigned(db: D1Database, sp: URLSearchParams): Promise<UnassignedResponse> {
  const date = q.date(sp, 'date') ?? ubToday();
  const list = await all<EmployeeRow>(
    db,
    `SELECT e.* FROM stays s JOIN employees e ON e.id = s.employee_id
     WHERE s.date = ?1 AND s.room_no IS NULL AND e.active = 1
     ORDER BY e.shift_code, e.surname, e.name`,
    date,
  );
  return { employees: list.map((e) => employeeDto({ ...e, current_room_no: null })) };
}

export async function getEmployee(db: D1Database, id: number, date = ubToday()): Promise<EmployeeWithRoom> {
  const [e] = await loadEmployeesWithRoom(db, date, 'e.id = ?3', id);
  if (!e) throw notFound('Ажилтан олдсонгүй.');
  return e;
}

/** emp_code давхардал (эхний тэггүй) → 400 details.existing_id */
async function assertUniqueCode(db: D1Database, emp_code: string | null, selfId?: number) {
  const key = empCodeKey(emp_code);
  if (!key) return;
  const rows = await all<{ id: number; emp_code: string }>(
    db,
    `SELECT id, emp_code FROM employees WHERE emp_code IS NOT NULL AND id IS NOT ?2
       AND (CASE WHEN ltrim(emp_code, '0') = '' THEN '0' ELSE ltrim(emp_code, '0') END) = ?1`,
    key,
    selfId ?? null,
  );
  const dup = rows.find((r) => empCodeKey(r.emp_code) === key);
  if (dup) throw invalid(`ID ${emp_code} өөр ажилтанд бүртгэлтэй.`, { existing_id: dup.id });
}

async function assertShift(db: D1Database, code: string | null) {
  if (!code) return;
  const row = await first<{ code: string }>(db, 'SELECT code FROM shift_codes WHERE code = ?1', code);
  if (!row) throw invalid(`Ээлжийн код ${code} бүртгэлгүй.`);
}

/** emp_code-ийн оролт → { emp_code, raw_id } (PRD §2.8) */
const codeFields = (v: unknown) => {
  if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) return { emp_code: null, raw_id: null };
  if (typeof v !== 'string' && typeof v !== 'number') throw invalid('emp_code: текст байна.');
  if (String(v).length > 50) throw invalid('emp_code хэт урт.');
  return normalizeEmpCode(v);
};

const shiftField = (v: unknown) => {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') throw invalid('shift_code: текст байна.');
  return normalizeShiftCode(v);
};

const requiredName = (v: unknown, name: string) => {
  const s = optNullableString(v, name, 200);
  if (!s) throw invalid(`${name} заавал.`);
  return s;
};

async function createEmployee(db: D1Database, body: CreateEmployeeRequest): Promise<CreateEmployeeResponse> {
  const { emp_code, raw_id } = codeFields(body.emp_code);
  const row = {
    emp_code,
    raw_id,
    surname: optNullableString(body.surname, 'surname', 200) ?? null,
    name: requiredName(body.name, 'name'),
    job_position: optNullableString(body.job_position, 'job_position', 200) ?? null,
    shift_code: shiftField(body.shift_code),
    phone: optNullableString(body.phone, 'phone', 100) ?? null,
    department: optNullableString(body.department, 'department', 200) ?? null,
    active: 1 as const,
  };
  await assertUniqueCode(db, emp_code);
  await assertShift(db, row.shift_code);

  // id-г урьдчилан тогтооно (change_log-д нэг batch-д хэрэгтэй); зэрэг үүсгэлтэд PK зөрвөл batch бүхлээрээ унана → дахин оролдоно
  for (let attempt = 0; ; attempt++) {
    const next = await first<{ id: number }>(
      db,
      `SELECT MAX(COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'employees'), 0),
                  COALESCE((SELECT MAX(id) FROM employees), 0)) + 1 AS id`,
    );
    const id = next!.id;
    const tx = new Tx(db, { device: deviceOf(body), source: 'app' });
    const full: EmployeeRow = { id, ...row, updated_at: tx.now };
    tx.sql(
      `INSERT INTO employees (id, emp_code, raw_id, surname, name, job_position, shift_code, phone, department, active, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, ?10)`,
      id,
      row.emp_code,
      row.raw_id,
      row.surname,
      row.name,
      row.job_position,
      row.shift_code,
      row.phone,
      row.department,
      tx.now,
    );
    tx.log({ action: 'employee.create', employee_id: id, new_value: JSON.stringify(full) });
    try {
      const { change_ids, updated_at } = await tx.commit();
      return { ok: true, change_ids, updated_at, employee: employeeDto({ ...full, current_room_no: null }) };
    } catch (e) {
      if (attempt < 2 && /UNIQUE|PRIMARY KEY/i.test(String(e))) continue;
      throw e;
    }
  }
}

const EDITABLE = ['emp_code', 'raw_id', 'surname', 'name', 'job_position', 'shift_code', 'phone', 'department', 'active'] as const;
type Editable = (typeof EDITABLE)[number];
const text = (v: unknown) => (v === null || v === undefined ? null : String(v));

async function updateEmployee(db: D1Database, id: number, body: UpdateEmployeeRequest): Promise<UpdateEmployeeResponse> {
  const cur = await getEmployee(db, id);
  const next: Partial<Record<Editable, string | number | null>> = {};
  if (body.emp_code !== undefined) {
    const f = codeFields(body.emp_code);
    next.emp_code = f.emp_code;
    next.raw_id = f.raw_id;
  }
  if (body.surname !== undefined) next.surname = optNullableString(body.surname, 'surname', 200) ?? null;
  if (body.name !== undefined) next.name = requiredName(body.name, 'name');
  if (body.job_position !== undefined) next.job_position = optNullableString(body.job_position, 'job_position', 200) ?? null;
  if (body.shift_code !== undefined) next.shift_code = shiftField(body.shift_code);
  if (body.phone !== undefined) next.phone = optNullableString(body.phone, 'phone', 100) ?? null;
  if (body.department !== undefined) next.department = optNullableString(body.department, 'department', 200) ?? null;
  const active = optBool(body.active, 'active');
  if (active !== undefined) next.active = active ? 1 : 0;

  const changed = EDITABLE.filter((k) => k in next && text(cur[k]) !== text(next[k]));
  await throwConflicts(
    db,
    changed.map((field) =>
      staleCheck(cur, body.expected_updated_at, {
        employee_id: id,
        field,
        server_value: text(cur[field]),
        your_value: text(next[field]),
      }),
    ),
    body.force,
  );
  if (!changed.length) return { ok: true, change_ids: [], updated_at: cur.updated_at, employee: employeeDto(cur) };
  if (changed.includes('emp_code')) await assertUniqueCode(db, next.emp_code as string | null, id);
  if (changed.includes('shift_code')) await assertShift(db, next.shift_code as string | null);

  const tx = new Tx(db, { device: deviceOf(body), source: 'app' });
  tx.sql(
    `UPDATE employees SET ${changed.map((k, i) => `${k} = ?${i + 1}`).join(', ')}, updated_at = ?${changed.length + 1}
     WHERE id = ?${changed.length + 2}`,
    ...changed.map((k) => next[k]),
    tx.now,
    id,
  );
  tx.log(
    ...changed.map((field) => ({
      action: 'employee.update',
      employee_id: id,
      field,
      old_value: text(cur[field]),
      new_value: text(next[field]),
    })),
  );
  const { change_ids, updated_at } = await tx.commit();
  return { ok: true, change_ids, updated_at, employee: employeeDto({ ...cur, ...next, updated_at } as EmployeeWithRoom) };
}

const OTHER_COMPANY = 'Бусад';

async function contractors(db: D1Database, sp: URLSearchParams): Promise<ContractorsResponse> {
  const date = q.date(sp, 'date') ?? ubToday();
  const list = await loadEmployeesWithRoom(
    db,
    date,
    `e.active = 1 AND e.shift_code IN (SELECT code FROM shift_codes WHERE kind = 'туслан')`,
  );
  const roomNos = [...new Set(list.map((e) => e.current_room_no).filter((r): r is string => !!r))];
  const companyOf = new Map(
    (
      await all<{ room_no: string; company: string | null }>(
        db,
        'SELECT room_no, company FROM rooms WHERE room_no IN (SELECT value FROM json_each(?1))',
        JSON.stringify(roomNos),
      )
    ).map((r) => [r.room_no, r.company]),
  );
  const groups = new Map<string, { employees: EmployeeDto[]; rooms: Set<string> }>();
  for (const e of list) {
    const company =
      (e.current_room_no && cleanText(companyOf.get(e.current_room_no))) || cleanText(e.department) || OTHER_COMPANY;
    const g = groups.get(company) ?? { employees: [], rooms: new Set<string>() };
    g.employees.push(employeeDto(e));
    if (e.current_room_no) g.rooms.add(e.current_room_no);
    groups.set(company, g);
  }
  const byNum = (a: string, b: string) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b);
  return {
    companies: [...groups]
      .sort(([a], [b]) => Number(a === OTHER_COMPANY) - Number(b === OTHER_COMPANY) || a.localeCompare(b))
      .map(([company, g]) => ({
        company,
        employees: g.employees.sort(
          (a, b) => lower(a.surname).localeCompare(lower(b.surname)) || lower(a.name).localeCompare(lower(b.name)),
        ),
        rooms: [...g.rooms].sort(byNum),
      })),
  };
}

export const routes: RouteDef[] = [
  { route: 'GET /api/employees', handler: (ctx) => listEmployees(ctx.db, ctx.query) },
  { route: 'POST /api/employees', handler: async (ctx) => createEmployee(ctx.db, await ctx.body<CreateEmployeeRequest>()) },
  { route: 'POST /api/employees/lookup', handler: async (ctx) => lookup(ctx.db, await ctx.body<LookupEmployeesRequest>()) },
  { route: 'GET /api/employees/unassigned', handler: (ctx) => unassigned(ctx.db, ctx.query) },
  {
    route: 'GET /api/employees/:id',
    handler: async (ctx): Promise<GetEmployeeResponse> => ({
      employee: employeeDto(await getEmployee(ctx.db, parseId(ctx.params.id), dateOr(ctx.query))),
    }),
  },
  {
    route: 'PATCH /api/employees/:id',
    handler: async (ctx) => updateEmployee(ctx.db, parseId(ctx.params.id), await ctx.body<UpdateEmployeeRequest>()),
  },
  { route: 'GET /api/contractors', handler: (ctx) => contractors(ctx.db, ctx.query) },
];
