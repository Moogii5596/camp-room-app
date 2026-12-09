// Ирцийн файл ↔ DB-ийн зөрүү (PRD §2.4–2.6, §2.8, §6.2). Цэвэр функц: юу ч бичихгүй.
// Dry-run = diffAttendance(мөрүүд); Commit = шийдвэртэйгээр (resolutions) дахин дуудаж, plan-ийг нэг db.batch()-аар бичнэ.
//
// Дүрэм:
//  - Тааруулалт: эхний тэггүй ID → овог + нэр (buildEmployeeIndex/matchEmployee). Олон ажилтан → ambiguous_name;
//    нэг ID өөр нэртэй → duplicate_id; файл дотор давхардсан ID / нэг ажилтанд хоёр мөр → duplicate_id.
//  - Танигдаагүй өдрийн / ээлжийн код → unknown_code. rooms-д байхгүй өрөө → unknown_room
//    (add_room → өрөөг нэмнэ; шийдээгүй бол room_no NULL + raw_room, §2.4).
//  - Сарын өдрүүд: файлд шинэ/өөр → upsert (source 'импорт', planned 0); файлд хоосон, DB-д 'импорт'/'автомат' → устгана.
//    DB-д 'гараар' өдрийг өөрчлөх бүрд manual_edit_differs (overwrite → дарна; анхдагч/keep → гараарх үлдэнэ).
//  - Ажилтны талбар (овог, нэр, албан тушаал, ээлж, ID оноох) — файлд утгатай бөгөөд өөр бол шинэчилнэ
//    (файлд хоосон талбар аппаас бөглөснийг арилгахгүй).
import { skewedRoomWarnings, type PairedSchedule } from '../rules/occupancy';
import { eachDay, monthRange } from '../schedule/dates';
import type {
  ImportConflict,
  ImportConflictKind,
  ImportDiffRow,
  ImportResolution,
  IsoDate,
  IsoMonth,
  ParsedAttendanceRow,
} from '../types/api';
import type { EmployeeRow, NewEmployee, RoomRow, StayRow, StaySource } from '../types/db';
import { findDuplicateIds } from './attendance';
import { buildEmployeeIndex, matchEmployee } from './match';
import { empCodeKey, nameKey } from './normalize';

export const IMPORT_STAY_SOURCE = 'импорт' as const;

export type DiffEmployee = Pick<EmployeeRow, 'id' | 'emp_code' | 'raw_id' | 'surname' | 'name' | 'job_position' | 'shift_code'> &
  Partial<Pick<EmployeeRow, 'active'>>;
export type DiffStay = Pick<StayRow, 'employee_id' | 'date' | 'room_no' | 'raw_room' | 'code' | 'source' | 'planned'>;

/** Нэг өдрийн утга (change_log-ийн StayLogValue-тэй ижил хэлбэр) */
export interface DayValue {
  code: string;
  room_no: string | null;
  raw_room: string | null;
  source: StaySource;
  planned: 0 | 1;
}

export interface DiffAttendanceInput {
  rows: readonly ParsedAttendanceRow[];
  month: IsoMonth;
  employees: readonly DiffEmployee[];
  /** Тухайн сарын stays (бүх эсвэл таарсан ажилтнуудын) */
  stays: readonly DiffStay[];
  rooms: readonly Pick<RoomRow, 'room_no'>[];
  shiftCodes: readonly string[];
  stayCodes: readonly string[];
  /** Хазайсан өрөөний анхааруулгад (хос ээлж) */
  schedules?: readonly PairedSchedule[];
  resolutions?: readonly ImportResolution[];
}

/** Ажилтны лавлагаа: байгаа (employee_id) эсвэл энэ импортоор үүсэх (new_key) */
export interface DiffEmployeeRef {
  employee_id: number | null;
  new_key: string | null;
}

export interface NewEmployeePlan {
  new_key: string;
  src_row: number;
  employee: NewEmployee;
}

export type PatchField = 'emp_code' | 'raw_id' | 'surname' | 'name' | 'job_position' | 'shift_code' | 'active';
export interface EmployeePatchPlan {
  employee_id: number;
  src_row: number;
  fields: Array<{ field: PatchField; old: string | null; new: string | null }>;
}

export interface StayWritePlan extends DiffEmployeeRef {
  src_row: number;
  /** overwrite_manual = хэрэглэгч «дарах» гэж шийдсэн гараарх өдөр (бусад нь batch дотор ч гараархыг хамгаална) */
  writes: Array<{ date: IsoDate; before: DayValue | null; after: DayValue | null; overwrite_manual?: true }>;
}

export interface NewRoomPlan {
  room_no: string;
  block_no: number;
  room_size: number;
  occupant_kind: 'үндсэн';
  src_row: number;
}

export interface AttendancePlan {
  new_employees: NewEmployeePlan[];
  employee_patches: EmployeePatchPlan[];
  stay_writes: StayWritePlan[];
  new_rooms: NewRoomPlan[];
}

export interface DiffAttendanceResult {
  diff: ImportDiffRow[];
  /** Шийдэгдээгүй зөрчлүүд (manual_edit_differs, unknown_room нь анхдагчаар шийдэгдэнэ — гэхдээ жагсаалтад) */
  conflicts: ImportConflict[];
  warnings: string[];
  summary: { rows: number; added: number; changed: number; unchanged: number; conflicts: number; skipped: number };
  /** Commit-д бодитоор бичигдэх мөрүүд (анхдагчаар шийдэгдэх зөрчилтэй мөр ч орно) — imports / хариуны тоо */
  written: { added: number; changed: number };
  /** Зөрчилгүй + анхдагчаар шийдэгдэх зөрчилтэй мөрүүдийн бичих төлөвлөгөө */
  plan: AttendancePlan;
}

/** Commit-ийг зогсоох зөрчил (шийдвэргүй бол 400). manual_edit_differs (= keep), unknown_room (= raw_room) нь үгүй. */
export const isBlockingConflict = (c: Pick<ImportConflict, 'kind'>) =>
  c.kind === 'ambiguous_name' || c.kind === 'duplicate_id' || c.kind === 'unknown_code';

/** Шинэ өрөөний блок: эхний цифрүүд (101→1, 924→9, 1012→10) — дугаарын сүүлийн 2 оронгүй. */
export function blockOfRoom(room_no: string): number {
  const digits = /^\d+/.exec(room_no)?.[0] ?? '';
  if (!digits) return 0;
  return Number(digits.slice(0, Math.max(1, digits.length - 2)));
}

const empLabel = (e: { emp_code: string | null; raw_id?: string | null; surname: string | null; name: string }) =>
  [e.emp_code ?? e.raw_id ?? null, e.surname, e.name].filter(Boolean).join(' ');

const sameDay = (a: { code: string; room_no: string | null; raw_room: string | null }, b: DayValue) =>
  a.code === b.code && (a.room_no ?? null) === b.room_no && (a.raw_room ?? null) === b.raw_room;

/** Зөвхөн үсгээр (цифр, тэмдэгтгүй): «Сансархишиг 940» = «Сансархишиг» — нэг ID-д өөр нэр гэж үзэхгүй, нэрийг ч солихгүй. */
const letterNameKey = (surname: string | null | undefined, name: string | null | undefined) =>
  nameKey((surname ?? '').replace(/[^\p{L}]+/gu, ' '), (name ?? '').replace(/[^\p{L}]+/gu, ' '));

const PATCHABLE: ReadonlyArray<keyof ParsedAttendanceRow> = [
  'room_no', 'raw_room', 'shift_code', 'emp_code', 'raw_id', 'surname', 'name', 'job_position', 'days',
];

export function diffAttendance(input: DiffAttendanceInput): DiffAttendanceResult {
  const { month } = input;
  const { from, to } = monthRange(month);
  const monthDays = eachDay(from, to);
  const stayCodes = new Set(input.stayCodes);
  const shiftCodes = new Set(input.shiftCodes);
  const knownRooms = new Set(input.rooms.map((r) => r.room_no));
  const empById = new Map(input.employees.map((e) => [e.id, e]));
  const idx = buildEmployeeIndex([...input.employees]);

  // ── Шийдвэрүүд (мөр тутамд) ──
  const skip = new Set<number>();
  const overwrite = new Set<number>();
  const addRoom = new Set<number>();
  const chosen = new Map<number, number>();
  const patches = new Map<number, Partial<ParsedAttendanceRow>>();
  for (const r of input.resolutions ?? []) {
    if (r.action === 'skip') skip.add(r.src_row);
    else if (r.action === 'overwrite') overwrite.add(r.src_row);
    else if (r.action === 'keep') overwrite.delete(r.src_row);
    else if (r.action === 'add_room') addRoom.add(r.src_row);
    else if (r.action === 'choose_employee') {
      if (empById.has(r.employee_id)) chosen.set(r.src_row, r.employee_id);
    } else if (r.action === 'edit') {
      const p: Partial<ParsedAttendanceRow> = { ...(patches.get(r.src_row) ?? {}) };
      for (const k of PATCHABLE) if (k in r.patch) (p as Record<string, unknown>)[k] = (r.patch as Record<string, unknown>)[k];
      patches.set(r.src_row, p);
    }
  }
  const rows: ParsedAttendanceRow[] = input.rows
    .filter((r) => !skip.has(r.src_row))
    .map((r) => (patches.has(r.src_row) ? { ...r, ...patches.get(r.src_row)!, src_row: r.src_row } : r));

  // Сарын stays: ажилтан → огноо → утга
  const staysByEmp = new Map<number, Map<IsoDate, DiffStay>>();
  for (const s of input.stays) {
    if (s.date < from || s.date > to) continue;
    let m = staysByEmp.get(s.employee_id);
    if (!m) staysByEmp.set(s.employee_id, (m = new Map()));
    m.set(s.date, s);
  }

  const conflicts: ImportConflict[] = [];
  const conflict = (c: ImportConflict) => conflicts.push(c);

  // ── 1. Тааруулалт ──
  interface Matched {
    row: ParsedAttendanceRow;
    ref: DiffEmployeeRef | null; // null = ambiguous / шийдэгдээгүй
    assign_code: boolean;
  }
  const fileDup = new Set<number>();
  for (const i of findDuplicateIds(rows)) {
    fileDup.add(i.src_row);
    conflict({ src_row: i.src_row, kind: 'duplicate_id', message: i.message, related_rows: i.related_rows });
  }
  const candidates = (ids: number[]) => ids.map((id) => ({ employee_id: id, label: empLabel(empById.get(id)!) }));
  const matched: Matched[] = rows.map((row) => {
    const pick = chosen.get(row.src_row);
    if (pick !== undefined) {
      const e = empById.get(pick)!;
      return { row, ref: { employee_id: pick, new_key: null }, assign_code: !empCodeKey(e.emp_code) && !!empCodeKey(row.emp_code) };
    }
    const m = matchEmployee(row, idx);
    if (m.kind === 'id') {
      const e = empById.get(m.employee_id)!;
      if (m.name_differs && !fileDup.has(row.src_row) && letterNameKey(e.surname, e.name) !== letterNameKey(row.surname, row.name)) {
        conflict({
          src_row: row.src_row,
          kind: 'duplicate_id',
          employee_id: e.id,
          message: `ID ${row.raw_id ?? row.emp_code}: файлд «${empLabel({ ...row, emp_code: null, raw_id: null })}», бүртгэлд «${empLabel({ ...e, emp_code: null, raw_id: null })}».`,
          candidates: candidates([e.id]),
        });
      }
      return { row, ref: { employee_id: m.employee_id, new_key: null }, assign_code: false };
    }
    if (m.kind === 'name') return { row, ref: { employee_id: m.employee_id, new_key: null }, assign_code: m.assign_code };
    if (m.kind === 'ambiguous') {
      conflict({
        src_row: row.src_row,
        kind: 'ambiguous_name',
        message: `«${empLabel({ ...row, emp_code: null, raw_id: null })}» — ${m.candidates.length} ажилтантай таарлаа, сонгоно уу.`,
        candidates: candidates(m.candidates),
      });
      return { row, ref: null, assign_code: false };
    }
    const ck = empCodeKey(row.emp_code);
    const new_key = ck != null ? `id:${ck}` : `name:${nameKey(row.surname, row.name) ?? `row${row.src_row}`}`;
    return { row, ref: { employee_id: null, new_key }, assign_code: false };
  });

  // Нэг ажилтан (эсвэл нэг шинэ түлхүүр) хоёр мөрөнд → давхардал (файлын ID-ийн давхардлаас гадна)
  const byRef = new Map<string, number[]>();
  for (const m of matched) {
    if (!m.ref) continue;
    const k = m.ref.employee_id !== null ? `e:${m.ref.employee_id}` : `n:${m.ref.new_key}`;
    const list = byRef.get(k);
    if (list) list.push(m.row.src_row);
    else byRef.set(k, [m.row.src_row]);
  }
  for (const list of byRef.values()) {
    if (list.length < 2) continue;
    for (const src_row of list) {
      if (fileDup.has(src_row)) continue;
      fileDup.add(src_row);
      conflict({
        src_row,
        kind: 'duplicate_id',
        message: `Нэг ажилтан файлд ${list.length} мөрөнд (мөр ${list.join(', ')}) — нэгийг алгасах эсвэл засна уу.`,
        related_rows: list.filter((x) => x !== src_row),
      });
    }
  }

  const blockedRows = new Set(conflicts.filter(isBlockingConflict).map((c) => c.src_row));

  // ── 2. Мөр бүр: код, өрөө, ажилтан, өдрүүд ──
  const plan: AttendancePlan = { new_employees: [], employee_patches: [], stay_writes: [], new_rooms: [] };
  const newRoomSet = new Set<string>();
  const roomShifts = new Map<string, Set<string>>();
  const diff: ImportDiffRow[] = [];
  const warnings: string[] = [];
  const written = { added: 0, changed: 0 };

  for (const { row, ref, assign_code } of matched) {
    const src_row = row.src_row;
    const before = conflicts.length;

    if (row.shift_code != null && !shiftCodes.has(row.shift_code)) {
      conflict({ src_row, kind: 'unknown_code', message: `Танигдаагүй ээлжийн код «${row.shift_code}» — тохиргоонд нэмэх эсвэл засна уу.` });
    }
    for (const [date, code] of Object.entries(row.days)) {
      if (date < from || date > to) {
        conflict({ src_row, kind: 'unknown_code', date, message: `${date} нь ${month} сард хамаарахгүй.` });
      } else if (!stayCodes.has(code)) {
        conflict({ src_row, kind: 'unknown_code', date, message: `${date}: танигдаагүй өдрийн код «${code}».` });
      }
    }
    let room_no = row.room_no ?? null;
    let raw_room = row.raw_room ?? null;
    if (room_no != null && !knownRooms.has(room_no)) {
      if (addRoom.has(src_row)) {
        if (!newRoomSet.has(room_no)) {
          newRoomSet.add(room_no);
          plan.new_rooms.push({ room_no, block_no: blockOfRoom(room_no), room_size: 4, occupant_kind: 'үндсэн', src_row });
        }
      } else {
        conflict({ src_row, kind: 'unknown_room', message: `${room_no} өрөө өрөөний жагсаалтад алга — нэмэх үү? (нэмэхгүй бол «өрөө танигдаагүй»)` });
        raw_room = raw_room ?? room_no;
        room_no = null;
      }
    }
    if (room_no != null && row.shift_code) {
      let set = roomShifts.get(room_no);
      if (!set) roomShifts.set(room_no, (set = new Set()));
      set.add(row.shift_code);
    }

    const blocking = !ref || blockedRows.has(src_row) || conflicts.slice(before).some(isBlockingConflict);
    const emp = ref?.employee_id != null ? empById.get(ref.employee_id)! : null;
    const label = empLabel(emp ?? row);

    // Ажилтан
    let isNew = false;
    let patch: EmployeePatchPlan | null = null;
    if (ref && ref.employee_id === null) {
      isNew = true;
      if (!blocking) {
        plan.new_employees.push({
          new_key: ref.new_key!,
          src_row,
          employee: {
            emp_code: row.emp_code ?? null,
            raw_id: row.raw_id ?? null,
            surname: row.surname || null,
            name: row.name ?? '',
            job_position: row.job_position ?? null,
            shift_code: row.shift_code ?? null,
            phone: null,
            department: null,
            active: 1,
          },
        });
      }
    } else if (emp) {
      const fields: EmployeePatchPlan['fields'] = [];
      const set = (field: Exclude<PatchField, 'active'>, v: string | null | undefined) => {
        if (v == null || v === '' || v === emp[field]) return;
        fields.push({ field, old: emp[field] ?? null, new: v });
      };
      // Идэвхгүй (жнь буцаасан импортоор) ажилтан файлд дахин ирвэл идэвхжүүлнэ
      if (emp.active === 0) fields.push({ field: 'active', old: '0', new: '1' });
      // Нэр: зөвхөн үсгээр ялгаатай бол (эсвэл хэрэглэгч choose_employee-ээр баталсан) шинэчилнэ
      if (letterNameKey(emp.surname, emp.name) !== letterNameKey(row.surname, row.name)) {
        set('surname', row.surname);
        set('name', row.name);
      }
      set('job_position', row.job_position);
      set('shift_code', row.shift_code);
      const ek = empCodeKey(row.emp_code);
      if (ek != null && (assign_code || empCodeKey(emp.emp_code) === ek)) {
        // §2.8: нэг хүн = нэг ID — өөр ажилтанд байгаа ID-г оноохгүй
        const holder = (idx.byCode.get(ek) ?? []).find((x) => x.id !== emp.id);
        if (holder) {
          warnings.push(`Мөр ${src_row}: ID ${row.emp_code} өөр ажилтанд (${empLabel(empById.get(holder.id) ?? holder)}) байгаа тул ${label}-д оноосонгүй.`);
        } else {
          set('emp_code', row.emp_code); // ID оноох эсвэл файлын бүтэн хэлбэр (02103)
          set('raw_id', row.raw_id);
        }
      }
      if (fields.length) patch = { employee_id: emp.id, src_row, fields };
    }

    // Өдрүүд
    const existing = (emp && staysByEmp.get(emp.id)) || new Map<IsoDate, DiffStay>();
    const writes: StayWritePlan['writes'] = [];
    const changed_dates: NonNullable<ImportDiffRow['changed_dates']> = [];
    for (const date of monthDays) {
      const code = row.days[date];
      const db = existing.get(date);
      const after: DayValue | null = code ? { code, room_no, raw_room, source: IMPORT_STAY_SOURCE, planned: 0 } : null;
      const beforeV: DayValue | null = db
        ? { code: db.code, room_no: db.room_no ?? null, raw_room: db.raw_room ?? null, source: db.source, planned: db.planned ? 1 : 0 }
        : null;
      if (after && beforeV && sameDay(beforeV, after)) continue;
      if (!after && !beforeV) continue;
      // Файлд хоосон: зөвхөн импорт/автомат өдрийг устгана (ээлж солилцооных үлдэнэ; гараар → зөрчил)
      if (!after && beforeV?.source === 'ээлж солилцоо') continue;
      if (beforeV?.source === 'гараар') {
        if (!overwrite.has(src_row)) {
          conflict({
            src_row,
            kind: 'manual_edit_differs',
            date,
            employee_id: emp?.id,
            message: `${label}, ${date}: гараар «${beforeV.code}» гэж зассан, файлд «${code ?? 'хоосон'}» — дарах уу?`,
          });
          continue;
        }
      }
      writes.push(beforeV?.source === 'гараар' ? { date, before: beforeV, after, overwrite_manual: true } : { date, before: beforeV, after });
      changed_dates.push({ date, old: beforeV?.code ?? null, new: after?.code ?? null });
    }
    if (!blocking) {
      if (patch) plan.employee_patches.push(patch);
      if (writes.length && ref) plan.stay_writes.push({ ...ref, src_row, writes });
      if (isNew) written.added++;
      else if (patch || writes.length) written.changed++;
    }

    const rowConflict = blockedRows.has(src_row) || conflicts.length > before;
    diff.push({
      src_row,
      status: rowConflict ? 'зөрчилтэй' : isNew ? 'шинэ' : patch || writes.length ? 'өөрчлөгдсөн' : 'өөрчлөлтгүй',
      employee_id: emp?.id ?? null,
      label,
      ...(changed_dates.length ? { changed_dates } : {}),
    });
  }

  if (input.schedules) {
    warnings.push(...skewedRoomWarnings([...roomShifts.keys()].sort().map((room_no) => ({ room_no })), roomShifts, input.schedules));
  }
  const count = (s: ImportDiffRow['status']) => diff.filter((d) => d.status === s).length;
  conflicts.sort((a, b) => a.src_row - b.src_row);
  return {
    diff,
    conflicts,
    warnings,
    summary: {
      rows: input.rows.length,
      added: count('шинэ'),
      changed: count('өөрчлөгдсөн'),
      unchanged: count('өөрчлөлтгүй'),
      conflicts: count('зөрчилтэй'),
      skipped: input.rows.length - rows.length,
    },
    written,
    plan,
  };
}

/** Зөрчлийн төрөл → тоо (хураангуй, тест) */
export function countConflicts(conflicts: readonly ImportConflict[]): Partial<Record<ImportConflictKind, number>> {
  const out: Partial<Record<ImportConflictKind, number>> = {};
  for (const c of conflicts) out[c.kind] = (out[c.kind] ?? 0) + 1;
  return out;
}
