// A04-3: Буцаалтын (POST /api/undo) цэвэр логик — change_log-ийн мөрүүдээс (write.ts-ийн хэлбэрээр) буцаах төлөвлөгөө,
// одоогийн утгатай харьцуулж зөрчил (хойно өөр хүн өөрчилсөн) олно. DB-д хандахгүй → unit тест.
//
// Нэг «нүд» (stays: ажилтан+өдөр; бусад: хүснэгт+түлхүүр+талбар) олон удаа өөрчлөгдсөн бол хамгийн эхний
// old_value-г сэргээж, хамгийн сүүлийн new_value-г одоогийн утгатай тулгана.
import type { ConflictItem } from '../../../src/domain/types/api';
import type { ChangeLogRow, StaySource } from '../../../src/domain/types/db';
import type { StayLogValue } from './write';

export type UndoTarget = Pick<ChangeLogRow, 'id' | 'action' | 'employee_id' | 'field' | 'old_value' | 'new_value' | 'date' | 'row_key'>;

/** row_key-ээр засагддаг хүснэгтүүд: PK ба буцааж болох талбарууд */
export const KEYED_TABLES = {
  rooms: {
    pk: 'room_no',
    fields: ['block_no', 'room_type', 'room_size', 'allowed_shifts', 'occupant_kind', 'company', 'is_new_hire_room', 'under_repair', 'active'],
  },
  shift_schedule: { pk: 'shift_code', fields: ['anchor_in_date', 'cycle_days', 'onsite_days', 'pair_code'] },
  shift_codes: { pk: 'code', fields: ['label', 'kind', 'has_schedule', 'fixed_room', 'active'] },
  stay_codes: { pk: 'code', fields: ['label', 'breakfast', 'lunch', 'dinner', 'bed_night'] },
  driver_types: { pk: 'code', fields: ['label', 'room_no', 'name_base', 'active'] },
} as const;
export type KeyedTable = keyof typeof KEYED_TABLES;
export const EMPLOYEE_FIELDS = ['emp_code', 'raw_id', 'surname', 'name', 'job_position', 'shift_code', 'phone', 'department', 'active'] as const;

const isKeyedTable = (t: string): t is KeyedTable => t in KEYED_TABLES;

export type FieldTable = 'employees' | KeyedTable;

export interface StayCell {
  employee_id: number;
  date: string;
  /** Одоо байх ёстой утга (сүүлийн new_value) */
  expect: StayLogValue | null;
  /** Сэргээх утга (эхний old_value) */
  restore: StayLogValue | null;
}
export interface FieldCell {
  table: FieldTable;
  /** employees → id; бусад → row_key */
  key: string;
  field: string;
  expect: string | null;
  restore: string | null;
}

export interface UndoPlan {
  stays: StayCell[];
  fields: FieldCell[];
  /** Үүсгэсэн мөрийг идэвхгүй болгох (active = 0) */
  deactivate: Array<{ table: 'employees' | 'rooms' | 'shift_codes' | 'driver_types'; key: string }>;
  /** Үүсгэсэн мөрийг устгах (stay_codes — ашиглагдаагүй бол; shift_schedule) */
  deleteRows: Array<{ table: 'stay_codes' | 'shift_schedule'; key: string; ids: number[] }>;
  deleteShiftChanges: number[];
  /** Өгөгдөлгүй мөр (import.commit) — зөвхөн undone болгоно */
  markers: UndoTarget[];
  /** undone=1 болгох change_log id (алгассанаас бусад бүгд) */
  done: number[];
  /** Танихгүй action — буцаахгүй, undone болгохгүй */
  skipped: Array<UndoTarget & { reason?: string }>;
}

const SOURCES: readonly StaySource[] = ['импорт', 'ээлж солилцоо', 'гараар', 'автомат'];

/** change_log-ийн stays утгыг (хуучин legacy {code, room_no, source} ч) StayLogValue болгоно. */
export function toStayValue(v: unknown): StayLogValue | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.code !== 'string') return null;
  const source = SOURCES.includes(o.source as StaySource) ? (o.source as StaySource) : 'гараар';
  return {
    code: o.code,
    room_no: o.room_no == null ? null : String(o.room_no),
    raw_room: o.raw_room == null ? null : String(o.raw_room),
    source,
    planned: o.planned === 1 || o.planned === true || o.planned === '1' ? 1 : 0,
  };
}

const parse = (s: string | null): unknown => {
  if (s === null) return null;
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
};

export const sameStay = (a: StayLogValue | null, b: StayLogValue | null) =>
  a === b || (!!a && !!b && a.code === b.code && a.room_no === b.room_no && a.raw_room === b.raw_room && a.source === b.source && a.planned === b.planned);

/** Мөрүүдээс буцаах төлөвлөгөө (id өсөхөөр эрэмбэлж нүд бүрийн эхний old, сүүлийн new). */
export function planUndo(rows: readonly UndoTarget[]): UndoPlan {
  const plan: UndoPlan = { stays: [], fields: [], deactivate: [], deleteRows: [], deleteShiftChanges: [], markers: [], done: [], skipped: [] };
  const stays = new Map<string, StayCell>();
  const fields = new Map<string, FieldCell>();
  const seen = new Set<string>();
  const once = (k: string) => (seen.has(k) ? false : (seen.add(k), true));
  const stay = (employee_id: number, date: string, oldV: unknown, newV: unknown) => {
    const k = `${employee_id}|${date}`;
    const cell = stays.get(k);
    if (cell) cell.expect = toStayValue(newV);
    else stays.set(k, { employee_id, date, restore: toStayValue(oldV), expect: toStayValue(newV) });
  };
  const field = (table: FieldTable, key: string, f: string, oldV: string | null, newV: string | null) => {
    const k = `${table}|${key}|${f}`;
    const cell = fields.get(k);
    if (cell) cell.expect = newV;
    else fields.set(k, { table, key, field: f, restore: oldV, expect: newV });
  };

  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    const [table, verb] = r.action.split('.');
    let ok = true;
    if (r.action === 'undo') ok = false;
    else if (r.action === 'import.commit') plan.markers.push(r);
    else if (r.employee_id != null && r.field?.startsWith('stays.') && /^stays\.\d{4}-\d{2}-\d{2}$/.test(r.field)) {
      // Нэг өдөр (stay.insert|update|delete, legacy ч)
      const o = parse(r.old_value);
      const n = parse(r.new_value);
      if (o === undefined || n === undefined) ok = false;
      else stay(r.employee_id, r.field.slice(6), o, n);
    } else if (r.employee_id != null && r.field === 'stays') {
      // Олон өдөр (stays.bulk, stays.recompute …): Record<date, StayLogValue|null>
      const o = parse(r.old_value) as Record<string, unknown> | null | undefined;
      const n = parse(r.new_value) as Record<string, unknown> | null | undefined;
      if (!o || !n || typeof o !== 'object' || typeof n !== 'object') ok = false;
      else for (const date of Object.keys(n).sort()) stay(r.employee_id, date, o[date] ?? null, n[date] ?? null);
    } else if (r.action === 'employee.update' && r.employee_id != null && (EMPLOYEE_FIELDS as readonly string[]).includes(r.field ?? '')) {
      field('employees', String(r.employee_id), r.field!, r.old_value, r.new_value);
    } else if (r.action === 'employee.create' && r.employee_id != null) {
      if (once(`employees|${r.employee_id}`)) plan.deactivate.push({ table: 'employees', key: String(r.employee_id) });
    } else if (verb === 'update' && isKeyedTable(table) && r.row_key != null && (KEYED_TABLES[table].fields as readonly string[]).includes(r.field ?? '')) {
      field(table, r.row_key, r.field!, r.old_value, r.new_value);
    } else if (verb === 'insert' && r.row_key != null && (table === 'rooms' || table === 'shift_codes' || table === 'driver_types')) {
      if (once(`${table}|${r.row_key}`)) plan.deactivate.push({ table, key: r.row_key });
    } else if (verb === 'insert' && r.row_key != null && (table === 'stay_codes' || table === 'shift_schedule')) {
      const ex = plan.deleteRows.find((d) => d.table === table && d.key === r.row_key);
      if (ex) ex.ids.push(r.id);
      else plan.deleteRows.push({ table, key: r.row_key, ids: [r.id] });
    } else if (r.action === 'shift_changes.insert' && r.row_key != null && /^\d+$/.test(r.row_key)) {
      plan.deleteShiftChanges.push(Number(r.row_key));
    } else ok = false;
    if (ok) plan.done.push(r.id);
    else plan.skipped.push(r);
  }
  plan.stays = [...stays.values()];
  plan.fields = [...fields.values()];
  return plan;
}

/** Одоогийн төлөв: stays (`emp|date`), бусад мөр (`table|key`) */
export interface CurrentState {
  stays: Map<string, (StayLogValue & { updated_at: string }) | undefined>;
  rows: Map<string, (Record<string, unknown> & { updated_at: string }) | undefined>;
}

export const text = (v: unknown) => (v === null || v === undefined ? null : String(v));
export const stayLabel = (v: StayLogValue | null) => (v ? [v.code, v.room_no ?? v.raw_room].filter(Boolean).join(' / ') : null);

/** Зөрчил: одоогийн утга сүүлд бичигдсэн утгаас өөр (хойно өөр засвар орсон). server_device-ийг дуудагч нөхнө. */
export function findConflicts(plan: UndoPlan, cur: CurrentState): Array<ConflictItem & { probe: { e?: number; d?: string; rk?: string } }> {
  const out: Array<ConflictItem & { probe: { e?: number; d?: string; rk?: string } }> = [];
  for (const s of plan.stays) {
    const row = cur.stays.get(`${s.employee_id}|${s.date}`);
    const now = row ? toStayValue(row) : null;
    if (sameStay(now, s.expect)) continue;
    out.push({
      employee_id: s.employee_id,
      date: s.date,
      field: 'code',
      server_value: stayLabel(now),
      your_value: stayLabel(s.restore),
      server_updated_at: row?.updated_at ?? '',
      server_device: null,
      probe: { e: s.employee_id, d: s.date },
    });
  }
  for (const f of plan.fields) {
    const row = cur.rows.get(`${f.table}|${f.key}`);
    const now = row ? text(row[f.field]) : null;
    if (row && now === f.expect) continue;
    out.push({
      ...(f.table === 'employees' ? { employee_id: Number(f.key) } : { room_no: f.key }),
      field: f.table === 'employees' ? f.field : `${f.table}.${f.field}`,
      server_value: now,
      your_value: f.restore,
      server_updated_at: row?.updated_at ?? '',
      server_device: null,
      probe: f.table === 'employees' ? { e: Number(f.key) } : { rk: f.key },
    });
  }
  return out;
}

// ── Хойших хамаарал (үүсгэсэн мөрийг идэвхгүй болгохоос өмнө) ──

/** Үүсгэсэн мөр бүрийн probe: ажилтан → e; бусад → rk + t (action-ийн хүснэгтийн угтвар) */
export const dependentProbes = (plan: UndoPlan) =>
  plan.deactivate.map((d) => (d.table === 'employees' ? { e: Number(d.key) } : { rk: d.key, t: d.table }));

/** Хойно (буцаагдаагүй) өөр засвар орсон үүсгэсэн мөр → ConflictItem. hits[i] = probes[i]-ийн сүүлийн мөр эсвэл null. */
export function dependentConflicts(
  plan: UndoPlan,
  hits: ReadonlyArray<{ device: string | null; at: string; action: string } | null>,
): ConflictItem[] {
  const out: ConflictItem[] = [];
  plan.deactivate.forEach((d, i) => {
    const h = hits[i];
    if (!h) return;
    out.push({
      ...(d.table === 'employees' ? { employee_id: Number(d.key) } : { room_no: d.key }),
      field: d.table === 'employees' ? 'active' : `${d.table}.active`,
      server_value: `хойно засагдсан (${h.action})`,
      your_value: '0',
      server_updated_at: h.at,
      server_device: h.device,
    });
  });
  return out;
}
