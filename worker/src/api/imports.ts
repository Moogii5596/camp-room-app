// A02-3: POST /api/import/dry-run, /api/import/commit, GET /api/imports (PRD §2.6–2.9).
// Файлыг браузер уншина (SheetJS) → энд мөрүүд ирнэ. Dry-run юу ч бичихгүй; commit = НЭГ db.batch()
// (imports мөр + өгөгдөл + change_log, source 'import', import_id). Уншилт ≤2 query (db.batch).
// Ирцийн зөрүү = src/domain/import (diffAttendance), ээлж солилцоо = src/domain/shiftchange (planShiftChange).
import {
  blockOfRoom,
  diffAttendance,
  isBlockingConflict,
  type DiffAttendanceResult,
  type DiffEmployee,
  type DiffStay,
  cleanText,
  empCodeKey,
  idCellValue,
  normalizeEmpCode,
  normalizeRoom,
  normalizeShiftCode,
  normalizeStayCode,
} from '../../../src/domain/import';
import { addDays, isIsoDate, monthRange } from '../../../src/domain/schedule';
import {
  planShiftChange,
  resolveShiftCodeChoices,
  type PlanEmployee,
  type PlanStay,
  type ShiftChangeConflict,
  type ShiftChangePlan,
  type ShiftCodeChoice,
} from '../../../src/domain/shiftchange';
import type {
  ImportCommitRequest,
  ImportCommitResponse,
  ImportConflict,
  ImportDryRunRequest,
  ImportDryRunResponse,
  ImportDto,
  ImportFileKind,
  ImportResolution,
  ListImportsResponse,
  ParsedAttendanceRow,
  ParsedShiftChangeRow,
} from '../../../src/domain/types/api';
import type { ImportRow, NewEmployee, ShiftCodeRow, ShiftScheduleRow } from '../../../src/domain/types/db';
import { ConflictError, deviceOf, invalid, reqMonth, reqString } from './http';
import type { RouteDef } from './router';
import { withLeaveDefaults } from './shiftchange';
import { chunkJson, stayLogValue, Tx, type StayWrite } from './write';

const MAX_ROWS = 5000;
const SHIFT_RANGE_BEFORE = 45;
const SHIFT_RANGE_AFTER = 60;
const OVERTIME_LOOKBACK = 30;

// ───────── Хүсэлт шалгах ─────────

const optStr = (v: unknown): string | null => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null);
const str = (v: unknown): string => optStr(v) ?? '';

function srcRow(v: unknown, i: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw invalid(`Мөр ${i + 1}: src_row бүхэл тоо байна.`);
  return v;
}

function rowsArray(v: unknown, name: string): unknown[] {
  if (!Array.isArray(v)) throw invalid(`${name} массив байна.`);
  if (v.length > MAX_ROWS) throw invalid(`${name}: ${MAX_ROWS}-аас олон мөр.`);
  return v;
}

function attendanceRows(v: unknown): ParsedAttendanceRow[] {
  return rowsArray(v, 'attendance_rows').map((x, i) => {
    const r = (x ?? {}) as Record<string, unknown>;
    const days: Record<string, string> = {};
    if (!r.days || typeof r.days !== 'object' || Array.isArray(r.days)) throw invalid(`Мөр ${i + 1}: days объект байна.`);
    for (const [d, c] of Object.entries(r.days as Record<string, unknown>)) {
      if (!isIsoDate(d) || typeof c !== 'string' || !c) throw invalid(`Мөр ${i + 1}: days буруу (${d}).`);
      days[d] = c;
    }
    return {
      src_row: srcRow(r.src_row, i),
      room_no: optStr(r.room_no),
      raw_room: optStr(r.raw_room),
      shift_code: optStr(r.shift_code),
      emp_code: optStr(r.emp_code),
      raw_id: optStr(r.raw_id),
      surname: str(r.surname),
      name: str(r.name),
      job_position: optStr(r.job_position),
      days,
    };
  });
}

function shiftChangeRows(v: unknown): ParsedShiftChangeRow[] {
  return rowsArray(v, 'shiftchange_rows').map((x, i) => {
    const r = (x ?? {}) as Record<string, unknown>;
    return {
      src_row: srcRow(r.src_row, i),
      shift_code: optStr(r.shift_code),
      emp_code: optStr(r.emp_code),
      raw_id: optStr(r.raw_id),
      surname: str(r.surname),
      name: str(r.name),
      job_position: optStr(r.job_position),
      phone: optStr(r.phone),
      department: optStr(r.department),
      note: str(r.note),
      date: isIsoDate(r.date) ? r.date : '', // уншигдаагүй огноо → planner bad_date
      room_no: optStr(r.room_no),
    };
  });
}

type EditPatch = Extract<ImportResolution, { action: 'edit' }>['patch'];
const PATCH_KEYS: Record<ImportFileKind, readonly string[]> = {
  attendance: ['room_no', 'raw_room', 'shift_code', 'emp_code', 'raw_id', 'surname', 'name', 'job_position', 'days'],
  shiftchange: ['shift_code', 'emp_code', 'raw_id', 'surname', 'name', 'job_position', 'phone', 'department', 'note', 'date', 'room_no'],
};

/** `edit` patch-ийг ирсэн мөртэй ижил хэвшүүлэлтээр (§2.4, §2.5, §2.8) шалгаж засна. Буруу → 400. */
function normalizePatch(raw: Record<string, unknown>, kind: ImportFileKind, i: number): EditPatch {
  const bad = (k: string, why = 'текст эсвэл тоо байна') => invalid(`resolutions[${i}].patch.${k}: ${why}.`);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'src_row') continue;
    if (!PATCH_KEYS[kind].includes(k)) throw bad(k, 'засах боломжгүй талбар');
    if (k === 'days') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad(k, 'огноо → код объект байна');
      const days: Record<string, string> = {};
      for (const [d, c] of Object.entries(v as Record<string, unknown>)) {
        if (!isIsoDate(d)) throw bad(k, `огноо «${d}» буруу`);
        if (c !== null && typeof c !== 'string') throw bad(k, `${d}: код текст байна`);
        const code = normalizeStayCode(c);
        if (code) days[d] = code;
      }
      out.days = days;
      continue;
    }
    if (v !== null && typeof v !== 'string' && typeof v !== 'number') throw bad(k);
    if (k === 'room_no') {
      const r = normalizeRoom(v);
      if (kind === 'shiftchange' && r.raw_room != null) throw bad(k, `өрөө «${r.raw_room}» танигдсангүй`);
      out.room_no = r.room_no;
      if (kind === 'attendance' && !('raw_room' in raw)) out.raw_room = r.raw_room;
    } else if (k === 'emp_code') {
      const e = normalizeEmpCode(idCellValue(v));
      out.emp_code = e.emp_code;
      if (!('raw_id' in raw)) out.raw_id = e.raw_id;
    } else if (k === 'shift_code') out.shift_code = normalizeShiftCode(v);
    else if (k === 'date') {
      if (!isIsoDate(v)) throw bad(k, 'огноо YYYY-MM-DD байна');
      out.date = v;
    } else if (k === 'surname' || k === 'name' || k === 'note') out[k] = cleanText(v) ?? '';
    else out[k] = cleanText(v);
  }
  return out as EditPatch;
}

const ACTIONS = new Set(['skip', 'overwrite', 'keep', 'edit', 'add_room', 'choose_employee']);
function resolutions(v: unknown, kind: ImportFileKind): ImportResolution[] {
  if (v === undefined || v === null) return [];
  return rowsArray(v, 'resolutions').map((x, i) => {
    const r = (x ?? {}) as Record<string, unknown>;
    const src_row = srcRow(r.src_row, i);
    if (typeof r.action !== 'string' || !ACTIONS.has(r.action)) throw invalid(`resolutions[${i}]: action буруу.`);
    if (r.action === 'edit') {
      if (!r.patch || typeof r.patch !== 'object' || Array.isArray(r.patch)) throw invalid(`resolutions[${i}]: patch объект байна.`);
      return { src_row, action: 'edit', patch: normalizePatch(r.patch as Record<string, unknown>, kind, i) };
    }
    if (r.action === 'choose_employee') {
      if (typeof r.employee_id !== 'number' || !Number.isInteger(r.employee_id)) throw invalid(`resolutions[${i}]: employee_id заавал.`);
      return { src_row, action: 'choose_employee', employee_id: r.employee_id };
    }
    return { src_row, action: r.action as 'skip' | 'overwrite' | 'keep' | 'add_room' };
  });
}

/**
 * shift_code_choices-ийн хэлбэр. Ирцэд сонголт илгээвэл 400 (хоосон [] = илгээгээгүйтэй адил).
 * Агуулгыг (shift_code_changes-д байгаа эсэх, давхардал) commit-ийн үед resolveShiftCodeChoices шалгана.
 */
export function shiftCodeChoices(v: unknown, kind: ImportFileKind): ShiftCodeChoice[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw invalid('shift_code_choices массив байна.');
  if (kind !== 'shiftchange' && v.length) throw invalid('shift_code_choices зөвхөн ээлж солилцооны импортод.');
  return v.map((x, i) => {
    const r = (x ?? {}) as Record<string, unknown>;
    if (typeof r.employee_id !== 'number' || !Number.isInteger(r.employee_id)) throw invalid(`shift_code_choices[${i}]: employee_id бүхэл тоо байна.`);
    if (typeof r.apply !== 'boolean') throw invalid(`shift_code_choices[${i}]: apply true/false байна.`);
    return { employee_id: r.employee_id, apply: r.apply };
  });
}

interface ParsedRequest {
  file_name: string;
  file_kind: ImportFileKind;
  month: string | null;
  attendance: ParsedAttendanceRow[];
  shiftchange: ParsedShiftChangeRow[];
}

function parseRequest(body: Partial<ImportDryRunRequest>): ParsedRequest {
  const file_name = reqString(body.file_name, 'file_name', 300);
  const file_kind = body.file_kind;
  if (file_kind === 'attendance') {
    return { file_name, file_kind, month: reqMonth(body.month), attendance: attendanceRows(body.attendance_rows), shiftchange: [] };
  }
  if (file_kind === 'shiftchange') {
    return { file_name, file_kind, month: null, attendance: [], shiftchange: shiftChangeRows(body.shiftchange_rows) };
  }
  throw invalid("file_kind: 'attendance' | 'shiftchange'.");
}

// ───────── Уншилт (нэг db.batch) ─────────

interface IdNext {
  employees: number;
  imports: number;
  shift_changes: number;
}
const NEXT_ID_SQL = (t: string) =>
  `max(coalesce((SELECT max(id) FROM ${t}), 0), coalesce((SELECT seq FROM sqlite_sequence WHERE name = '${t}'), 0)) + 1`;
const nextIdsStmt = (db: D1Database) =>
  db.prepare(
    `SELECT ${NEXT_ID_SQL('employees')} AS employees, ${NEXT_ID_SQL('imports')} AS imports, ${NEXT_ID_SQL('shift_changes')} AS shift_changes`,
  );

type Sched = ShiftScheduleRow;
interface Common {
  employees: Array<PlanEmployee & DiffEmployee>;
  rooms: Array<{ room_no: string; active: 0 | 1 }>;
  shiftCodes: Array<Pick<ShiftCodeRow, 'code' | 'has_schedule' | 'active'>>;
  stayCodes: string[];
  schedules: Sched[];
  driverTypes: Array<{ active: 0 | 1 }>;
  ids: IdNext;
}

async function loadAll(db: D1Database, extra: D1PreparedStatement[]): Promise<{ common: Common; extra: D1Result[] }> {
  const res = await db.batch([
    db.prepare('SELECT id, emp_code, raw_id, surname, name, job_position, shift_code, phone, department, active FROM employees ORDER BY id'),
    db.prepare('SELECT room_no, active FROM rooms'),
    db.prepare('SELECT code, has_schedule, active FROM shift_codes'),
    db.prepare('SELECT code FROM stay_codes'),
    db.prepare('SELECT * FROM shift_schedule ORDER BY anchor_in_date'),
    db.prepare('SELECT active FROM driver_types'),
    nextIdsStmt(db),
    ...extra,
  ]);
  const r = <T>(i: number) => res[i].results as unknown as T[];
  return {
    common: {
      employees: r(0),
      rooms: r(1),
      shiftCodes: r(2),
      stayCodes: r<{ code: string }>(3).map((x) => x.code),
      schedules: r(4),
      driverTypes: r(5),
      ids: r<IdNext>(6)[0],
    },
    extra: res.slice(7),
  };
}

// ───────── Ирц ─────────

async function runAttendance(db: D1Database, req: ParsedRequest, res: ImportResolution[]) {
  const { from, to } = monthRange(req.month!);
  const { common, extra } = await loadAll(db, [
    db.prepare('SELECT employee_id, date, room_no, raw_room, code, source, planned FROM stays WHERE date BETWEEN ?1 AND ?2').bind(from, to),
  ]);
  const diff = diffAttendance({
    rows: req.attendance,
    month: req.month!,
    employees: common.employees,
    stays: extra[0].results as unknown as DiffStay[],
    rooms: common.rooms,
    shiftCodes: common.shiftCodes.filter((s) => s.active).map((s) => s.code),
    stayCodes: common.stayCodes,
    schedules: common.schedules,
    resolutions: res,
  });
  return { common, diff };
}

// ───────── Ээлж солилцоо ─────────

const SC_BLOCKING = new Set(['ambiguous_name', 'duplicate_id', 'unknown_code', 'bad_date', 'missing_name']);

/** API-ийн ImportConflictKind-д байхгүй төрлийг (bad_date, missing_name) unknown_code болгоно — мессеж нь тайлбарлана. */
const toApiConflict = (c: ShiftChangeConflict): ImportConflict => ({
  ...c,
  kind: c.kind === 'bad_date' || c.kind === 'missing_name' ? 'unknown_code' : c.kind,
});

async function runShiftChange(db: D1Database, req: ParsedRequest, res: ImportResolution[], commit: boolean, choices: ShiftCodeChoice[] = []) {
  // Шийдвэр: skip → мөрийг хасна; edit → талбарыг засна; overwrite / choose_employee / add_room → planner-т
  const skip = new Set(res.filter((r) => r.action === 'skip').map((r) => r.src_row));
  const edits = new Map<number, Partial<ParsedShiftChangeRow>>();
  for (const r of res) if (r.action === 'edit') edits.set(r.src_row, { ...(edits.get(r.src_row) ?? {}), ...(r.patch as Partial<ParsedShiftChangeRow>) });
  let rows = req.shiftchange
    .filter((r) => !skip.has(r.src_row))
    .map((r) => (edits.has(r.src_row) ? { ...r, ...edits.get(r.src_row)!, src_row: r.src_row } : r));

  const dates = rows.map((r) => r.date).filter(isIsoDate).sort();
  const lo = dates.length ? addDays(dates[0], -SHIFT_RANGE_BEFORE) : '0000-00-00';
  const hi = dates.length ? addDays(dates[dates.length - 1], SHIFT_RANGE_AFTER) : '0000-00-00';
  const { common, extra } = await loadAll(db, [
    db.prepare('SELECT employee_id, date, room_no, raw_room, code, source, planned FROM stays WHERE date BETWEEN ?1 AND ?2').bind(lo, hi),
    db
      .prepare("SELECT employee_id, date FROM shift_changes WHERE kind = 'overtime' AND date >= ?1 AND date < ?2")
      .bind(dates.length ? addDays(dates[0], -OVERTIME_LOOKBACK) : '9999', dates[0] ?? '0000'),
    db
      .prepare('SELECT employee_id, date, kind FROM shift_changes WHERE date BETWEEN ?1 AND ?2')
      .bind(dates[0] ?? '9999', dates[dates.length - 1] ?? '0000'),
  ]);

  const known = new Set(common.rooms.map((r) => r.room_no));
  const addRoomRows = new Set(res.filter((r) => r.action === 'add_room').map((r) => r.src_row));
  const new_rooms: Array<{ room_no: string; src_row: number }> = [];
  const warnings: string[] = [];
  rows = rows.map((r) => {
    if (!r.room_no || known.has(r.room_no)) return r;
    if (addRoomRows.has(r.src_row)) {
      if (!new_rooms.some((n) => n.room_no === r.room_no)) new_rooms.push({ room_no: r.room_no, src_row: r.src_row });
      return r;
    }
    if (!commit) return r; // dry-run: unknown_room зөрчлөөр харуулна
    warnings.push(`Мөр ${r.src_row}: өрөө ${r.room_no} жагсаалтад алга — өрөөг оноолгүй (өмнөх өрөө / өрөөгүй).`);
    return { ...r, room_no: null };
  });
  const plan = planShiftChange({
    rows,
    employees: common.employees,
    schedules: common.schedules,
    shiftCodes: common.shiftCodes,
    // Хүснэгтэд байгаа өрөө (идэвхгүй ч) = мэдэгдэх; add_room-оор нэмэх өрөө
    rooms: [...common.rooms.map((r) => ({ room_no: r.room_no, active: 1 as const })), ...new_rooms.map((n) => ({ room_no: n.room_no, active: 1 as const }))],
    stays: extra[0].results as unknown as PlanStay[],
    previousOvertime: extra[1].results as unknown as Array<{ employee_id: number; date: string }>,
    driverTypes: common.driverTypes,
    overwrite_manual_rows: res.filter((r) => r.action === 'overwrite').map((r) => r.src_row),
    chosen_employees: res.flatMap((r) => (r.action === 'choose_employee' ? [{ src_row: r.src_row, employee_id: r.employee_id }] : [])),
  });
  plan.warnings.push(...warnings);

  // §2.8: ID-г өөр ажилтанд байгаа бол оноохгүй (choose_employee)
  const byCode = new Map<string, number[]>();
  for (const e of common.employees) {
    const k = empCodeKey(e.emp_code);
    if (k) byCode.set(k, [...(byCode.get(k) ?? []), e.id]);
  }
  plan.employee_patches = plan.employee_patches.filter((p) => {
    const k = empCodeKey(p.patch.emp_code);
    if (k && (byCode.get(k) ?? []).some((id) => id !== p.employee_id)) {
      plan.warnings.push(`Мөр ${p.src_row}: ID ${p.patch.emp_code} өөр ажилтанд байгаа тул оноосонгүй.`);
      delete p.patch.emp_code;
      delete p.patch.raw_id;
      delete p.old.emp_code;
      delete p.old.raw_id;
    }
    return Object.keys(p.patch).length > 0;
  });

  // Давтан импорт: (ажилтан, огноо, төрөл) shift_changes-д байгаа бол дахин оруулахгүй
  // Идэвхгүй ажилтан файлд ирвэл идэвхжүүлнэ (буцаасан импортыг дахин оруулах г.м.)
  const empActive = new Map(common.employees.map((e) => [e.id, e.active]));
  const reactivate = new Map<number, number>();
  for (const x of [...plan.events, ...plan.stay_ops]) {
    if (x.employee_id !== null && empActive.get(x.employee_id) === 0 && !reactivate.has(x.employee_id)) reactivate.set(x.employee_id, x.src_row);
  }
  // Ээлжийн код: зөвхөн хэрэглэгчийн «солих» сонголт (PRD §2.9, 2026-12-09); буруу сонголт → 400
  const resolved = resolveShiftCodeChoices(plan.shift_code_changes, choices);
  if (resolved.error) throw invalid(resolved.error);
  const shiftCodeApply = resolved.apply;

  const existingEv = new Set((extra[2].results as Array<{ employee_id: number; date: string; kind: string }>).map((e) => `${e.employee_id}|${e.date}|${e.kind}`));
  plan.events = plan.events.filter((e) => e.employee_id === null || !existingEv.has(`${e.employee_id}|${e.date}|${e.kind}`));

  // Бичигдэх мөрүүдээр төлөв, тоо
  const added = new Set(plan.new_employees.flatMap((n) => n.src_rows));
  const changed = new Set(
    [...plan.stay_ops, ...plan.employee_patches, ...plan.events]
      .map((x) => x.src_row)
      .concat([...reactivate.values()], shiftCodeApply.map((c) => c.src_rows[c.src_rows.length - 1]))
      .filter((r) => !added.has(r)),
  );
  for (const d of plan.diff) {
    if (d.status === 'өөрчлөлтгүй' && changed.has(d.src_row)) d.status = 'өөрчлөгдсөн';
    else if (d.status === 'өөрчлөгдсөн' && !changed.has(d.src_row)) d.status = 'өөрчлөлтгүй';
  }
  const count = (st: string) => plan.diff.filter((d) => d.status === st).length;
  plan.summary = { ...plan.summary, added: count('шинэ'), changed: count('өөрчлөгдсөн'), unchanged: count('өөрчлөлтгүй'), conflicts: count('зөрчилтэй') };
  return {
    common,
    plan,
    new_rooms,
    skipped: req.shiftchange.length - rows.length,
    written: { added: added.size, changed: changed.size },
    reactivate,
    shiftCodeApply,
  };
}

// ───────── Commit-ийн туслах ─────────

const EMP_COLS = ['emp_code', 'raw_id', 'surname', 'name', 'job_position', 'shift_code', 'phone', 'department', 'active'] as const;

function insertEmployees(tx: Tx, list: Array<{ id: number; employee: NewEmployee }>) {
  if (!list.length) return;
  const rows = list.map(({ id, employee }) => ({ id, ...Object.fromEntries(EMP_COLS.map((c) => [c, employee[c] ?? null])) }));
  for (const chunk of chunkJson(rows)) {
    tx.sql(
      `INSERT INTO employees (id, ${EMP_COLS.join(', ')}, updated_at)
       SELECT j.value->>'id', ${EMP_COLS.map((c) => `j.value->>'${c}'`).join(', ')}, ?1 FROM json_each(?2) AS j`,
      tx.now,
      chunk,
    );
  }
  tx.log(
    ...rows.map((r) => ({
      action: 'employee.create',
      employee_id: r.id,
      new_value: JSON.stringify({ ...r, updated_at: tx.now }),
    })),
  );
}

/** Талбар тус бүрт нэг UPDATE (json_each) + employee.update лог мөр бүрт. */
function updateEmployees(tx: Tx, patches: Array<{ employee_id: number; field: string; old: string | null; new: string | null }>) {
  const byField = new Map<string, Array<{ id: number; v: string | null }>>();
  for (const p of patches) {
    if (!(EMP_COLS as readonly string[]).includes(p.field)) continue;
    byField.set(p.field, [...(byField.get(p.field) ?? []), { id: p.employee_id, v: p.new }]);
  }
  for (const [field, list] of byField) {
    for (const chunk of chunkJson(list)) {
      tx.sql(
        `UPDATE employees SET ${field} = (SELECT j.value->>'v' FROM json_each(?2) AS j WHERE j.value->>'id' = employees.id), updated_at = ?1
         WHERE id IN (SELECT j.value->>'id' FROM json_each(?2) AS j)`,
        tx.now,
        chunk,
      );
    }
  }
  tx.log(
    ...patches.map((p) => ({
      action: 'employee.update',
      employee_id: p.employee_id,
      field: p.field,
      old_value: p.old,
      new_value: p.new,
    })),
  );
}

function insertRooms(tx: Tx, list: Array<{ room_no: string; block_no: number; room_size: number; occupant_kind: string }>) {
  if (!list.length) return;
  const rooms = list.map(({ room_no, block_no, room_size, occupant_kind }) => ({ room_no, block_no, room_size, occupant_kind }));
  tx.sql(
    `INSERT INTO rooms (room_no, block_no, room_size, occupant_kind, updated_at)
     SELECT j.value->>'room_no', j.value->>'block_no', j.value->>'room_size', j.value->>'occupant_kind', ?1 FROM json_each(?2) AS j`,
    tx.now,
    JSON.stringify(rooms),
  );
  tx.log(...rooms.map((r) => ({ action: 'rooms.insert', row_key: r.room_no, new_value: JSON.stringify({ ...r, updated_at: tx.now }) })));
}

function insertImport(tx: Tx, id: number, req: ParsedRequest, s: { rows: number; added: number; changed: number; skipped: number }) {
  tx.sql(
    `INSERT INTO imports (id, at, file_name, file_kind, month, rows, added, changed, skipped, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?2)`,
    id,
    tx.now,
    req.file_name,
    req.file_kind === 'shiftchange' ? 'shift_change' : 'attendance',
    req.month,
    s.rows,
    s.added,
    s.changed,
    s.skipped,
  );
}

const refuse = (conflicts: ImportConflict[]) => {
  throw invalid(`Шийдээгүй зөрчилтэй ${new Set(conflicts.map((c) => c.src_row)).size} мөр байна — засах, алгасах эсвэл сонгоно уу.`, {
    conflicts,
  });
};

// ───────── Commit ─────────

async function commitAttendance(db: D1Database, req: ParsedRequest, res: ImportResolution[], device: string): Promise<ImportCommitResponse> {
  const { common, diff } = await runAttendance(db, req, res);
  const blocking = diff.conflicts.filter(isBlockingConflict);
  if (blocking.length) refuse(blocking);
  const { plan } = diff;
  const summary = { ...diff.summary, ...diff.written };
  const import_id = common.ids.imports;
  const tx = new Tx(db, { device, source: 'import', import_id });
  insertImport(tx, import_id, req, summary);

  insertRooms(tx, plan.new_rooms);
  let nextEmp = common.ids.employees;
  const keyToId = new Map<string, number>();
  const created = plan.new_employees.map((n) => {
    const id = nextEmp++;
    keyToId.set(n.new_key, id);
    return { id, employee: n.employee };
  });
  insertEmployees(tx, created);
  updateEmployees(tx, plan.employee_patches.flatMap((p) => p.fields.map((f) => ({ employee_id: p.employee_id, ...f }))));
  const writes: Array<StayWrite & { overwrite_manual?: true }> = plan.stay_writes.flatMap((w) => {
    const employee_id = w.employee_id ?? keyToId.get(w.new_key!)!;
    return w.writes.map((d) => ({ employee_id, date: d.date, before: d.before, after: d.after, overwrite_manual: d.overwrite_manual }));
  });
  writeStays(tx, writes);
  tx.log({ action: 'import.commit', row_key: String(import_id), new_value: JSON.stringify(summaryJson(req, summary, writes.length)) });
  await tx.commit();
  return {
    ok: true,
    import_id,
    added: summary.added,
    changed: summary.changed,
    skipped: summary.skipped,
    shift_codes_changed: plan.employee_patches.filter((p) => p.fields.some((f) => f.field === 'shift_code')).length,
    pending_overtime_decisions: [],
    ask_drivers: false,
  };
}

/**
 * Stays бичилт: хэрэглэгч «дарах» гэж шийдсэн гараарх өдрөөс бусдыг guardManual-аар — уншсанаас хойш
 * өөр төхөөрөмж гараар зассан өдрийг batch дотор ч дарахгүй.
 */
function writeStays(tx: Tx, writes: Array<StayWrite & { overwrite_manual?: true }>) {
  const strip = ({ overwrite_manual: _, ...w }: StayWrite & { overwrite_manual?: true }): StayWrite => w;
  tx.stays(writes.filter((w) => !w.overwrite_manual).map(strip), 'bulk', undefined, true);
  tx.stays(writes.filter((w) => w.overwrite_manual).map(strip), 'bulk');
}

/** Explicit id (imports/employees/shift_changes) зэрэг импорттой давхцвал нэг удаа дахин уншиж оролдоно. */
async function withIdRetry<T>(run: () => Promise<T>): Promise<T> {
  const isIdRace = (e: unknown) => /UNIQUE constraint failed|PRIMARY KEY/i.test(String((e as Error)?.message ?? e));
  try {
    return await run();
  } catch (e) {
    if (!isIdRace(e)) throw e;
  }
  try {
    return await run();
  } catch (e) {
    if (isIdRace(e)) throw new ConflictError([], 'Өөр импорт зэрэг бичигдэж байна — дахин оролдоно уу.');
    throw e;
  }
}

const summaryJson = (req: ParsedRequest, s: object, stay_writes: number) => ({
  file_name: req.file_name,
  file_kind: req.file_kind,
  month: req.month,
  ...s,
  stay_writes,
});

async function commitShiftChange(
  db: D1Database,
  req: ParsedRequest,
  res: ImportResolution[],
  choices: ShiftCodeChoice[],
  device: string,
): Promise<ImportCommitResponse> {
  const { common, plan, new_rooms, skipped, written, reactivate, shiftCodeApply } = await runShiftChange(db, req, res, true, choices);
  const blocking = plan.conflicts.filter((c) => SC_BLOCKING.has(c.kind)).map(toApiConflict);
  if (blocking.length) refuse(blocking);
  const import_id = common.ids.imports;
  const tx = new Tx(db, { device, source: 'import', import_id });
  const summary = { ...plan.summary, ...written, skipped };
  insertImport(tx, import_id, req, summary);
  insertRooms(
    tx,
    new_rooms.map((n) => ({ room_no: n.room_no, block_no: blockOfRoom(n.room_no), room_size: 4, occupant_kind: 'үндсэн' })),
  );

  let nextEmp = common.ids.employees;
  const keyToId = new Map<string, number>();
  const created = plan.new_employees.map((n) => {
    const id = nextEmp++;
    keyToId.set(n.new_key, id);
    return { id, employee: n.employee };
  });
  insertEmployees(tx, created);
  updateEmployees(
    tx,
    plan.employee_patches.flatMap((p) =>
      Object.entries(p.patch).map(([field, v]) => ({
        employee_id: p.employee_id,
        field,
        old: (p.old as Record<string, string | null>)[field] ?? null,
        new: (v as string | null) ?? null,
      })),
    ).concat(
      [...reactivate.keys()].map((employee_id) => ({ employee_id, field: 'active', old: '0', new: '1' })),
      shiftCodeApply.map((c) => ({ employee_id: c.employee_id, field: 'shift_code', old: c.old, new: c.new })),
    ),
  );
  const idOf = (r: { employee_id: number | null; new_key: string | null }) => r.employee_id ?? keyToId.get(r.new_key!)!;

  // shift_changes (id-г урьдчилан олгоно — лог row_key)
  let nextSc = common.ids.shift_changes;
  const events = plan.events.map((e) => ({
    id: nextSc++,
    date: e.date,
    kind: e.kind,
    employee_id: idOf(e),
    shift_code: e.shift_code && common.shiftCodes.some((s) => s.code === e.shift_code) ? e.shift_code : null,
    note: e.note,
    import_id,
  }));
  for (const chunk of chunkJson(events)) {
    tx.sql(
      `INSERT INTO shift_changes (id, date, kind, employee_id, shift_code, note, import_id, updated_at)
       SELECT j.value->>'id', j.value->>'date', j.value->>'kind', j.value->>'employee_id', j.value->>'shift_code', j.value->>'note',
              j.value->>'import_id', ?1 FROM json_each(?2) AS j`,
      tx.now,
      chunk,
    );
  }
  tx.log(
    ...events.map((e) => ({
      action: 'shift_changes.insert',
      employee_id: e.employee_id,
      row_key: String(e.id),
      date: e.date,
      new_value: JSON.stringify({ ...e, updated_at: tx.now }),
    })),
  );

  const overwriteRows = new Set(res.filter((r) => r.action === 'overwrite').map((r) => r.src_row));
  const writes: Array<StayWrite & { overwrite_manual?: true }> = plan.stay_ops.map((op) => ({
    employee_id: idOf(op),
    date: op.date,
    before: op.old ? stayLogValue(op.old) : null,
    after: op.op === 'upsert' ? stayLogValue(op) : null,
    ...(op.old?.source === 'гараар' && overwriteRows.has(op.src_row) ? { overwrite_manual: true as const } : {}),
  }));
  writeStays(tx, writes);
  tx.log({ action: 'import.commit', row_key: String(import_id), new_value: JSON.stringify(summaryJson(req, summary, writes.length)) });
  await tx.commit();
  return {
    ok: true,
    import_id,
    added: summary.added,
    changed: summary.changed,
    skipped,
    shift_codes_changed: shiftCodeApply.length,
    // leave_date_default: бичсэний дараа overtime-decisions-ийн default-той ижил query-гээр (A04-4)
    pending_overtime_decisions: await withLeaveDefaults(db, plan.pending_overtime_decisions),
    ask_drivers: plan.ask_drivers,
  };
}

const dryRunOf = (
  req: ParsedRequest,
  r: {
    summary: ShiftChangePlan['summary'];
    diff: ImportDryRunResponse['diff'];
    conflicts: ImportConflict[];
    warnings: string[];
    shift_code_changes?: ImportDryRunResponse['shift_code_changes'];
  },
): ImportDryRunResponse => ({
  file_kind: req.file_kind,
  month: req.month,
  summary: { rows: r.summary.rows, added: r.summary.added, changed: r.summary.changed, unchanged: r.summary.unchanged, conflicts: r.summary.conflicts },
  diff: r.diff,
  conflicts: r.conflicts,
  warnings: r.warnings,
  shift_code_changes: r.shift_code_changes ?? [], // ирцэд []
});

const importDto = (r: ImportRow & { undone: number }): ImportDto => ({
  id: r.id,
  at: r.at,
  file_name: r.file_name,
  file_kind: r.file_kind === 'shift_change' ? 'shiftchange' : 'attendance',
  month: r.month,
  rows: r.rows,
  added: r.added,
  changed: r.changed,
  skipped: r.skipped,
  undone: !!r.undone,
});

export const routes: RouteDef[] = [
  {
    route: 'POST /api/import/dry-run',
    handler: async (ctx): Promise<ImportDryRunResponse> => {
      const body = await ctx.body<ImportDryRunRequest & { resolutions?: unknown }>();
      const req = parseRequest(body);
      // Шийдвэр ирвэл commit-той ижил замаар урьдчилан харуулна
      const res = resolutions(body.resolutions, req.file_kind);
      if (req.file_kind === 'attendance') {
        const { diff } = await runAttendance(ctx.db, req, res);
        return dryRunOf(req, diff satisfies DiffAttendanceResult);
      }
      const { plan } = await runShiftChange(ctx.db, req, res, false);
      return dryRunOf(req, { ...plan, conflicts: plan.conflicts.map(toApiConflict) });
    },
  },
  {
    route: 'POST /api/import/commit',
    handler: async (ctx): Promise<ImportCommitResponse> => {
      const body = await ctx.body<ImportCommitRequest>();
      const device = deviceOf(body);
      const req = parseRequest(body);
      const res = resolutions(body.resolutions, req.file_kind);
      const choices = shiftCodeChoices(body.shift_code_choices, req.file_kind);
      return withIdRetry(() =>
        req.file_kind === 'attendance' ? commitAttendance(ctx.db, req, res, device) : commitShiftChange(ctx.db, req, res, choices, device),
      );
    },
  },
  {
    route: 'GET /api/imports',
    handler: async (ctx): Promise<ListImportsResponse> => {
      const { results } = await ctx.db
        .prepare(
          `SELECT i.*, (u.undo_of IS NOT NULL) AS undone FROM imports AS i
           LEFT JOIN (SELECT DISTINCT undo_of FROM change_log WHERE action = 'undo' AND undo_of LIKE 'import:%') AS u
             ON u.undo_of = 'import:' || i.id
           ORDER BY i.id DESC LIMIT 500`,
        )
        .all<ImportRow & { undone: number }>();
      return { imports: results.map(importDto) };
    },
  },
];
