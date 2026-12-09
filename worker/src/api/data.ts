// Нийтлэг уншилт, DTO хөрвүүлэлт, зөрчлийн (409) шалгалт — бүх API модуль үүнийг ашиглана (давтахгүй).
import type {
  ConflictItem,
  DriverTypeDto,
  EmployeeDto,
  RoomDto,
  ShiftCodeDto,
  ShiftScheduleDto,
  StayCodeDto,
  StayDto,
} from '../../../src/domain/types/api';
import type {
  DriverTypeRow,
  EmployeeRow,
  RoomRow,
  ShiftCodeRow,
  ShiftScheduleRow,
  StayCodeRow,
  StayRow,
} from '../../../src/domain/types/db';
import { ConflictError } from './http';

// ── DTO ──

export const roomDto = (r: RoomRow): RoomDto => ({
  room_no: r.room_no,
  block_no: String(r.block_no),
  room_type: r.room_type,
  room_size: r.room_size,
  allowed_shifts: r.allowed_shifts ? r.allowed_shifts.split(',').map((s) => s.trim()).filter(Boolean) : [],
  occupant_kind: r.occupant_kind,
  company: r.company,
  is_new_hire_room: !!r.is_new_hire_room,
  under_repair: !!r.under_repair,
  active: !!r.active,
  updated_at: r.updated_at,
});

export const employeeDto = (e: EmployeeRow & { current_room_no?: string | null }): EmployeeDto => ({
  id: e.id,
  emp_code: e.emp_code,
  raw_id: e.raw_id,
  surname: e.surname ?? '',
  name: e.name,
  job_position: e.job_position,
  shift_code: e.shift_code,
  phone: e.phone,
  department: e.department,
  active: !!e.active,
  ...(e.current_room_no !== undefined ? { current_room_no: e.current_room_no } : {}),
  updated_at: e.updated_at,
});

export const stayDto = (s: StayRow): StayDto => ({
  employee_id: s.employee_id,
  date: s.date,
  room_no: s.room_no,
  raw_room: s.raw_room,
  code: s.code,
  source: s.source,
  planned: !!s.planned,
  updated_at: s.updated_at,
});

export const stayCodeDto = (s: StayCodeRow): StayCodeDto => ({
  code: s.code,
  label: s.label,
  breakfast: s.breakfast,
  lunch: s.lunch,
  dinner: s.dinner,
  bed_night: s.bed_night,
});

export const shiftCodeDto = (s: ShiftCodeRow): ShiftCodeDto => ({
  code: s.code,
  label: s.label,
  kind: s.kind,
  has_schedule: !!s.has_schedule,
  fixed_room: s.fixed_room,
  active: !!s.active,
});

export const scheduleDto = (s: ShiftScheduleRow): ShiftScheduleDto => ({
  shift_code: s.shift_code,
  anchor_in_date: s.anchor_in_date,
  cycle_days: s.cycle_days,
  onsite_days: s.onsite_days,
});

/** driver_types-ийн PK = code (TEXT); API-ийн `id` = SQLite rowid (тогтвортой). */
export type DriverTypeWithId = DriverTypeRow & { id: number };
export const driverTypeDto = (d: DriverTypeWithId): DriverTypeDto => ({
  id: d.id,
  label: d.label,
  room_no: d.room_no,
  active: !!d.active,
});

/** «02103 Овог Нэр» — түүх, тайланд */
export const employeeLabel = (e: Pick<EmployeeRow, 'emp_code' | 'surname' | 'name'>) =>
  [e.emp_code, e.surname, e.name].filter(Boolean).join(' ');

// ── Тохиргоо унших ──

export const all = async <T>(db: D1Database, sql: string, ...binds: unknown[]): Promise<T[]> =>
  (await db.prepare(sql).bind(...binds).all<T>()).results;
export const first = async <T>(db: D1Database, sql: string, ...binds: unknown[]): Promise<T | null> =>
  db.prepare(sql).bind(...binds).first<T>();

export const loadSchedules = (db: D1Database) => all<ShiftScheduleRow>(db, 'SELECT * FROM shift_schedule ORDER BY anchor_in_date');
export const loadShiftCodes = (db: D1Database) => all<ShiftCodeRow>(db, 'SELECT * FROM shift_codes ORDER BY rowid');
export const loadStayCodes = (db: D1Database) => all<StayCodeRow>(db, 'SELECT * FROM stay_codes ORDER BY rowid');
export const loadDriverTypes = (db: D1Database) =>
  all<DriverTypeWithId>(db, 'SELECT rowid AS id, * FROM driver_types ORDER BY rowid');
export const loadRooms = (db: D1Database) => all<RoomRow>(db, 'SELECT * FROM rooms ORDER BY block_no, CAST(room_no AS INTEGER), room_no');

/** Нэг дуудлагаар бүх тохиргоо (batch = 1 query) */
export async function loadConfig(db: D1Database) {
  const [schedules, shiftCodes, stayCodes, driverTypes] = await db.batch([
    db.prepare('SELECT * FROM shift_schedule ORDER BY anchor_in_date'),
    db.prepare('SELECT * FROM shift_codes ORDER BY rowid'),
    db.prepare('SELECT * FROM stay_codes ORDER BY rowid'),
    db.prepare('SELECT rowid AS id, * FROM driver_types ORDER BY rowid'),
  ]);
  return {
    schedules: schedules.results as unknown as ShiftScheduleRow[],
    shiftCodes: shiftCodes.results as unknown as ShiftCodeRow[],
    stayCodes: stayCodes.results as unknown as StayCodeRow[],
    driverTypes: driverTypes.results as unknown as DriverTypeWithId[],
  };
}

/** Олон id-аар унших (json_each — 100 параметрийн хязгааргүй) */
export const byIds = <T>(db: D1Database, table: string, col: string, ids: readonly (number | string)[]) =>
  ids.length
    ? all<T>(db, `SELECT * FROM ${table} WHERE ${col} IN (SELECT value FROM json_each(?1))`, JSON.stringify([...new Set(ids)]))
    : Promise.resolve([] as T[]);

/** Ажилтны stays (from..to, хоёулаа орно) */
export const loadStays = (db: D1Database, employeeIds: readonly number[], from: string, to: string) =>
  employeeIds.length
    ? all<StayRow>(
        db,
        `SELECT * FROM stays WHERE employee_id IN (SELECT value FROM json_each(?1)) AND date BETWEEN ?2 AND ?3 ORDER BY employee_id, date`,
        JSON.stringify([...new Set(employeeIds)]),
        from,
        to,
      )
    : Promise.resolve([] as StayRow[]);

// ── Зөрчил (409, PRD §6.1) ──

/**
 * Клиентийн харсан updated_at-аас серверийнх шинэ бол ConflictItem. expected===undefined → шалгахгүй
 * (хүсэлтэд ирээгүй); null → «мөр байгаагүй гэж харсан» (мөр байвал зөрчил).
 */
export function staleCheck(
  server: { updated_at: string } | null,
  expected: string | null | undefined,
  item: Omit<ConflictItem, 'server_updated_at' | 'server_device'>,
): (ConflictItem & { _needsDevice: true }) | null {
  if (expected === undefined || !server) return null;
  if (expected !== null && server.updated_at <= expected) return null;
  return { ...item, server_updated_at: server.updated_at, server_device: null, _needsDevice: true };
}

/** Зөрчил байвал сүүлд өөрчилсөн төхөөрөмжийг (change_log) нөхөж ConflictError шиднэ. force=true бол алгасна. */
export async function throwConflicts(
  db: D1Database,
  items: Array<(ConflictItem & { _needsDevice?: true }) | null>,
  force?: boolean,
): Promise<void> {
  const list = items.filter((x): x is ConflictItem & { _needsDevice?: true } => !!x);
  if (force || !list.length) return;
  // Нэг query (json_each): D1 free-д хүсэлт тутамд ≤50 query
  const keys = list.map((c, i) => ({ i, e: c.employee_id ?? null, d: c.date ?? null, r: c.employee_id === undefined ? (c.room_no ?? null) : null }));
  const rows = await all<{ i: number; device: string | null }>(
    db,
    `SELECT k.value->>'i' AS i,
       CASE WHEN k.value->>'e' IS NOT NULL THEN
         (SELECT device FROM change_log WHERE employee_id = k.value->>'e'
            AND (k.value->>'d' IS NULL OR date = k.value->>'d' OR date IS NULL OR field = 'stays') ORDER BY id DESC LIMIT 1)
       ELSE (SELECT device FROM change_log WHERE row_key = k.value->>'r' ORDER BY id DESC LIMIT 1) END AS device
     FROM json_each(?1) AS k`,
    JSON.stringify(keys),
  ).catch(() => [] as Array<{ i: number; device: string | null }>);
  for (const r of rows) list[Number(r.i)].server_device = r.device ?? null;
  for (const c of list) delete c._needsDevice;
  throw new ConflictError(list);
}
