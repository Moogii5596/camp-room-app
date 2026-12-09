// Ээлж солилцооны импортын дүрэм (PRD §2.9, §3) → бичих төлөвлөгөө. Цэвэр функц: юу ч бичихгүй.
// Dry-run = planShiftChange(уншсан мөрүүд). Commit = шийдвэрээр (skip / edit / overwrite) мөрүүдийг засаад дахин дуудаж,
// гарсан ops-ыг нэг db.batch()-аар (+ change_log) бичнэ.
//
// Дүрэм (хэрэглэгч баталсан 2026-12-09):
//  - R1/R2/R3 (in): тэр өдөр тэр код; дараагийн өдрөөс ӨӨРИЙН ээлжийн явах өдрийн өмнөх өдөр хүртэл R (planned).
//    Ээлж нь хуваарьгүй (NEW, N, …) бол тэр өдөр хуваариараа ирж буй ээлжийн явах өдрөөр. Явах өдрийн D1-ийг
//    тавихгүй — «out» файлаар орно.
//  - D1/D2/D3 (out): тэр өдөр тэр код; хойших дараалсан R-ийг хасна.
//  - OVERTIME: тэр өдрөөс дараагийн ээлж солих (ирэх) өдөр хүртэл R, түүний дараах явах өдөр D1 (planned).
//  - Өрөө бөглөсөн → тэр өрөөнд; хоосон → өмнөх өрөөндөө; шинэ ажилтан өрөөгүй → «Өрөөгүй ажилтан» (room_no=null).
//  - Гараар (source='гараар') зассан өдрийг дарахгүй → manual_edit_differs зөрчил (overwrite_manual_rows-оор дарна).
//  - Утас, хэлтсийг ажилтанд шинэчилнэ; ID-гүй ажилтанд жинхэнэ ID орвол онооно.
import type { ImportConflictKind, ImportDiffRow, IsoDate, ParsedShiftChangeRow } from '../types/api';
import type { EmployeeRow, NewEmployee, RoomRow, ShiftChangeKind, ShiftCodeRow, StayRow } from '../types/db';
import {
  arrivingShiftOn,
  nextAnyDeparture,
  nextDeparture,
  nextShiftChangeDay,
  type CycleSchedule,
} from './cycle';
import { matchShiftChangeRows, type MatchResult } from './match';
import { addDays, empCodeKey, normalizeNote, noteKind } from './normalize';

export const SHIFT_CHANGE_SOURCE = 'ээлж солилцоо' as const;

export type PlanEmployee = Pick<
  EmployeeRow,
  'id' | 'emp_code' | 'raw_id' | 'surname' | 'name' | 'job_position' | 'shift_code' | 'phone' | 'department' | 'active'
>;
export type PlanStay = Pick<StayRow, 'employee_id' | 'date' | 'room_no' | 'raw_room' | 'code' | 'source' | 'planned'>;
type DayStay = Omit<PlanStay, 'employee_id' | 'date'>;

export interface ShiftChangePlanInput {
  rows: readonly ParsedShiftChangeRow[];
  employees: readonly PlanEmployee[];
  schedules: readonly CycleSchedule[];
  shiftCodes: readonly Pick<ShiftCodeRow, 'code' | 'has_schedule' | 'active'>[];
  rooms: readonly Pick<RoomRow, 'room_no' | 'active'>[];
  /** Холбогдох ажилтнуудын одоогийн stays (файлын огнооноос ~45 хоног өмнө — ~60 хоног хойш) */
  stays: readonly PlanStay[];
  /** Өмнөх импортуудын OVERTIME (shift_changes kind='overtime') — сунгалт хараахан дуусаагүй */
  previousOvertime?: readonly { employee_id: number; date: IsoDate }[];
  driverTypes?: readonly { active: 0 | 1 }[];
  /** Хэрэглэгч «дарах» гэж шийдсэн мөрүүд: гараар зассан өдрийг ч дарна */
  overwrite_manual_rows?: readonly number[];
  /** Урьдчилан тооцсон тааруулалт (заавал биш; хэрэглэгч сонгосон employee_id-тай) */
  match?: MatchResult;
}

export type ShiftChangeConflictKind = ImportConflictKind | 'ambiguous_name' | 'bad_date' | 'missing_name';

export interface ShiftChangeConflict {
  src_row: number;
  kind: ShiftChangeConflictKind;
  message: string;
  date?: IsoDate;
  employee_id?: number;
  related_rows?: number[];
  candidates?: number[];
}

/** Ажилтны лавлагаа: байгаа (employee_id) эсвэл энэ импортоор шинээр үүсэх (new_key). */
export interface EmployeeRef {
  employee_id: number | null;
  new_key: string | null;
}

export interface NewEmployeePlan {
  new_key: string;
  src_rows: number[];
  employee: NewEmployee;
}

export type EmployeePatch = Partial<Pick<EmployeeRow, 'emp_code' | 'raw_id' | 'phone' | 'department' | 'shift_code'>>;
export interface EmployeePatchPlan {
  employee_id: number;
  src_row: number;
  patch: EmployeePatch;
  old: EmployeePatch;
}

export interface ShiftChangeEventPlan extends EmployeeRef {
  src_row: number;
  date: IsoDate;
  kind: ShiftChangeKind;
  shift_code: string | null;
  note: string;
}

export type StayOp =
  | (EmployeeRef & {
      op: 'upsert';
      src_row: number;
      date: IsoDate;
      code: string;
      room_no: string | null;
      raw_room: string | null;
      planned: 0 | 1;
      source: typeof SHIFT_CHANGE_SOURCE;
      old: DayStay | null;
    })
  | (EmployeeRef & { op: 'delete'; src_row: number; date: IsoDate; old: DayStay });

export interface ShiftChangePlan {
  new_employees: NewEmployeePlan[];
  employee_patches: EmployeePatchPlan[];
  events: ShiftChangeEventPlan[];
  stay_ops: StayOp[];
  conflicts: ShiftChangeConflict[];
  warnings: string[];
  diff: ImportDiffRow[];
  summary: { rows: number; added: number; changed: number; unchanged: number; conflicts: number };
  pending_overtime_decisions: Array<{ employee_id: number; label: string; since: IsoDate }>;
  ask_drivers: boolean;
  /** Жолоочийн R1 өдөр (файлын хамгийн эхний ирэх өдөр) */
  driver_date: IsoDate | null;
}

const label = (e: { surname: string | null; name: string }) => `${e.surname ?? ''} ${e.name}`.trim();
const KIND_ORDER: Record<ShiftChangeKind, number> = { in: 0, overtime: 1, out: 2 };

export function planShiftChange(input: ShiftChangePlanInput): ShiftChangePlan {
  const { rows, employees, schedules } = input;
  const conflicts: ShiftChangeConflict[] = [];
  const warnings: string[] = [];
  const empById = new Map(employees.map((e) => [e.id, e]));
  const knownShift = new Map(input.shiftCodes.filter((s) => s.active).map((s) => [s.code, s]));
  const knownRoom = new Set(input.rooms.filter((r) => r.active).map((r) => r.room_no));
  const scheduleByCode = new Map(schedules.map((s) => [s.shift_code, s]));
  const overwriteRows = new Set(input.overwrite_manual_rows ?? []);
  const match = input.match ?? matchShiftChangeRows(rows, employees);
  const matchByRow = new Map(match.matches.map((m) => [m.src_row, m]));
  for (const c of match.conflicts) conflicts.push({ ...c });

  // ── 1. Мөр бүрийг шалгаж, ажилтнаар бүлэглэнэ ──
  interface ValidRow {
    row: ParsedShiftChangeRow;
    kind: ShiftChangeKind;
    note: string;
    ref: EmployeeRef;
    key: string;
  }
  const groups = new Map<string, ValidRow[]>();
  const events: ShiftChangeEventPlan[] = [];
  for (const row of rows) {
    const note = normalizeNote(row.note);
    let ok = true;
    if (!row.surname && !row.name) {
      conflicts.push({ src_row: row.src_row, kind: 'missing_name', message: `Мөр ${row.src_row}: овог, нэр хоосон.` });
      ok = false;
    }
    if (!note) {
      conflicts.push({
        src_row: row.src_row,
        kind: 'unknown_code',
        message: `Мөр ${row.src_row}: note «${row.note}» танигдсангүй (R1–R3, D1–D3, OVERTIME).`,
      });
      ok = false;
    }
    if (!row.date) {
      conflicts.push({ src_row: row.src_row, kind: 'bad_date', message: `Мөр ${row.src_row}: огноо уншигдсангүй.` });
      ok = false;
    }
    if (row.shift_code && !knownShift.has(row.shift_code)) {
      conflicts.push({
        src_row: row.src_row,
        kind: 'unknown_code',
        message: `Мөр ${row.src_row}: ээлжийн код «${row.shift_code}» тохиргоонд алга — нэмэх үү?`,
      });
    }
    if (row.room_no && !knownRoom.has(row.room_no)) {
      conflicts.push({
        src_row: row.src_row,
        kind: 'unknown_room',
        message: `Мөр ${row.src_row}: өрөө ${row.room_no} өрөөний жагсаалтад алга — нэмэх үү?`,
      });
    }
    const m = matchByRow.get(row.src_row);
    if (!ok || !m || m.by === 'ambiguous') continue;
    const ref: EmployeeRef = { employee_id: m.employee_id, new_key: m.employee_id === null ? m.new_key : null };
    const key = ref.employee_id !== null ? `e:${ref.employee_id}` : `n:${ref.new_key}`;
    const v: ValidRow = { row, kind: noteKind(note!), note: note!, ref, key };
    groups.set(key, [...(groups.get(key) ?? []), v]);
    const emp = ref.employee_id !== null ? empById.get(ref.employee_id) : undefined;
    events.push({ ...ref, src_row: row.src_row, date: row.date, kind: v.kind, shift_code: row.shift_code ?? emp?.shift_code ?? null, note: v.note });
  }

  // ── 2. Ажилтан: шинэ / шинэчлэл ──
  const new_employees: NewEmployeePlan[] = [];
  const employee_patches: EmployeePatchPlan[] = [];
  const firstNonNull = <T>(list: ValidRow[], f: (r: ParsedShiftChangeRow) => T | null) => {
    for (const v of list) {
      const x = f(v.row);
      if (x !== null && x !== undefined && x !== '') return { value: x, src_row: v.row.src_row };
    }
    return null;
  };
  const usableShift = (code: string | null) => (code && knownShift.has(code) ? code : null);

  for (const [, list] of groups) {
    list.sort((a, b) => a.row.src_row - b.row.src_row);
    const seen = new Map<string, number>();
    for (const v of list) {
      const k = `${v.note}|${v.row.date}`;
      const first = seen.get(k);
      if (first !== undefined) {
        warnings.push(`Мөр ${v.row.src_row}: мөр ${first}-тэй давхардсан (${label(v.row)}, ${v.note} ${v.row.date}).`);
      } else seen.set(k, v.row.src_row);
    }
    const ref = list[0].ref;
    const r0 = list[0].row;
    if (ref.employee_id === null) {
      new_employees.push({
        new_key: ref.new_key!,
        src_rows: list.map((v) => v.row.src_row),
        employee: {
          emp_code: firstNonNull(list, (r) => r.emp_code)?.value ?? null,
          raw_id: firstNonNull(list, (r) => r.raw_id)?.value ?? null,
          surname: r0.surname || null,
          name: r0.name,
          job_position: firstNonNull(list, (r) => r.job_position)?.value ?? null,
          shift_code: usableShift(firstNonNull(list, (r) => r.shift_code)?.value ?? null),
          phone: firstNonNull(list, (r) => r.phone)?.value ?? null,
          department: firstNonNull(list, (r) => r.department)?.value ?? null,
          active: 1,
        },
      });
      continue;
    }
    const emp = empById.get(ref.employee_id)!;
    const patch: EmployeePatch = {};
    const old: EmployeePatch = {};
    let src_row = r0.src_row;
    const setField = <K extends keyof EmployeePatch>(k: K, v: { value: EmployeePatch[K]; src_row: number } | null) => {
      if (!v || v.value === emp[k]) return;
      patch[k] = v.value;
      old[k] = emp[k];
      src_row = Math.min(src_row, v.src_row);
    };
    setField('phone', firstNonNull(list, (r) => r.phone));
    setField('department', firstNonNull(list, (r) => r.department));
    if (!empCodeKey(emp.emp_code)) {
      const code = firstNonNull(list, (r) => r.emp_code);
      if (code) {
        setField('emp_code', code);
        setField('raw_id', firstNonNull(list, (r) => r.raw_id));
      }
    }
    const shift = firstNonNull(list, (r) => usableShift(r.shift_code));
    if (shift && shift.value !== emp.shift_code) {
      const curScheduled = emp.shift_code ? knownShift.get(emp.shift_code)?.has_schedule : 0;
      const newScheduled = knownShift.get(shift.value)?.has_schedule;
      if (curScheduled && !newScheduled) {
        warnings.push(`${label(emp)}: ээлж ${emp.shift_code} → файлд ${shift.value} — ээлжийг өөрчлөөгүй.`);
      } else {
        setField('shift_code', shift);
      }
    }
    if (Object.keys(patch).length) employee_patches.push({ employee_id: emp.id, src_row, patch, old });
  }

  // ── 3. Өдрийн кодууд ──
  const staysByEmp = new Map<number, Map<IsoDate, DayStay>>();
  for (const s of input.stays) {
    const m = staysByEmp.get(s.employee_id) ?? new Map<IsoDate, DayStay>();
    m.set(s.date, { room_no: s.room_no, raw_room: s.raw_room, code: s.code, source: s.source, planned: s.planned });
    staysByEmp.set(s.employee_id, m);
  }
  const stay_ops: StayOp[] = [];
  const manualSeen = new Set<string>();

  for (const [, list] of groups) {
    const ref = list[0].ref;
    const emp = ref.employee_id !== null ? empById.get(ref.employee_id) : undefined;
    const orig = (ref.employee_id !== null && staysByEmp.get(ref.employee_id)) || new Map<IsoDate, DayStay>();
    const work = new Map(orig);
    const touched = new Map<IsoDate, number>();
    const who = emp ? label(emp) : label(list[0].row);

    const lastRoomBefore = (d: IsoDate): string | null => {
      let best: IsoDate | null = null;
      let room: string | null = null;
      for (const [date, s] of work) {
        if (date < d && s.room_no && (best === null || date > best)) {
          best = date;
          room = s.room_no;
        }
      }
      return room;
    };
    const manualBlocked = (d: IsoDate, src_row: number, cur: DayStay, next: string | null): boolean => {
      if (cur.source !== 'гараар' || overwriteRows.has(src_row)) return false;
      const k = `${ref.employee_id ?? ref.new_key}|${d}`;
      if (!manualSeen.has(k)) {
        manualSeen.add(k);
        conflicts.push({
          src_row,
          kind: 'manual_edit_differs',
          date: d,
          employee_id: ref.employee_id ?? undefined,
          message: `${who}, ${d}: гараар «${cur.code}» гэж зассан, файлаар «${next ?? 'хоосон'}» — дарах уу?`,
        });
      }
      return true;
    };
    const set = (d: IsoDate, code: string, room: string | null, planned: 0 | 1, src_row: number) => {
      const cur = work.get(d);
      if (cur && cur.code === code && cur.room_no === room) return;
      if (cur && cur.code !== code && manualBlocked(d, src_row, cur, code)) return;
      work.set(d, { code, room_no: room, raw_room: cur?.raw_room ?? null, source: SHIFT_CHANGE_SOURCE, planned });
      touched.set(d, src_row);
    };
    /** d-ээс хойшхи дараалсан R-ийг хасна (гараар зассан R дээр зогсоно). */
    const removeRAfter = (d: IsoDate, src_row: number) => {
      for (let x = addDays(d, 1); work.get(x)?.code === 'R'; x = addDays(x, 1)) {
        if (manualBlocked(x, src_row, work.get(x)!, null)) break;
        work.delete(x);
        touched.set(x, src_row);
      }
    };

    const ordered = [...list].sort((a, b) =>
      a.row.date === b.row.date ? KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.row.src_row - b.row.src_row : a.row.date < b.row.date ? -1 : 1,
    );
    for (const { row, kind, note } of ordered) {
      const d = row.date;
      const carried = lastRoomBefore(d);
      const roomAt = (x: IsoDate) => row.room_no ?? work.get(x)?.room_no ?? carried;
      if (kind === 'in') {
        const shift = row.shift_code ?? emp?.shift_code ?? null;
        const sched = (shift && scheduleByCode.get(shift)) || arrivingShiftOn(schedules, d);
        set(d, note, roomAt(d), 0, row.src_row);
        if (!sched) {
          warnings.push(`Мөр ${row.src_row}: ${who} — ээлж «${shift ?? ''}» хуваарьгүй, ${d} нь ээлж ирэх өдөр биш → зөвхөн ${note}.`);
          continue;
        }
        const dep = nextDeparture(sched, d);
        for (let x = addDays(d, 1); x < dep; x = addDays(x, 1)) set(x, 'R', roomAt(x), 1, row.src_row);
      } else if (kind === 'out') {
        set(d, note, work.get(d)?.room_no ?? carried, 0, row.src_row);
        removeRAfter(d, row.src_row);
      } else {
        const until = nextShiftChangeDay(schedules, d);
        set(d, 'R', roomAt(d), 0, row.src_row);
        if (!until) {
          warnings.push(`Мөр ${row.src_row}: ${who} — ээлжийн хуваарь тохируулаагүй, OVERTIME-ийг зөвхөн ${d}-нд.`);
          continue;
        }
        for (let x = addDays(d, 1); x <= until; x = addDays(x, 1)) set(x, 'R', roomAt(x), 1, row.src_row);
        const leave = nextAnyDeparture(schedules, until)!;
        set(leave, 'D1', roomAt(leave), 1, row.src_row);
        removeRAfter(leave, row.src_row);
      }
    }

    // ── өөрчлөлт → ops ──
    const dates = [...new Set([...orig.keys(), ...work.keys()])].sort();
    for (const date of dates) {
      const a = orig.get(date);
      const b = work.get(date);
      if (!b) {
        stay_ops.push({ ...ref, op: 'delete', src_row: touched.get(date)!, date, old: a! });
      } else if (!a || a.code !== b.code || a.room_no !== b.room_no || a.planned !== b.planned || a.source !== b.source) {
        stay_ops.push({
          ...ref,
          op: 'upsert',
          src_row: touched.get(date)!,
          date,
          code: b.code,
          room_no: b.room_no,
          raw_room: b.raw_room,
          planned: b.planned,
          source: SHIFT_CHANGE_SOURCE,
          old: a ?? null,
        });
      }
    }
  }

  // ── 4. Сунгалтын шийдвэр, жолооч ──
  const dates = rows.map((r) => r.date).filter(Boolean).sort();
  const minDate = dates[0] ?? null;
  const leavingOrExtended = new Set(
    [...groups.values()].flat().filter((v) => v.kind !== 'in' && v.ref.employee_id !== null).map((v) => v.ref.employee_id!),
  );
  const pendingMap = new Map<number, IsoDate>();
  for (const p of input.previousOvertime ?? []) {
    if (leavingOrExtended.has(p.employee_id) || !minDate) continue;
    const st = staysByEmp.get(p.employee_id);
    const stillR = st && [...st].some(([date, s]) => date >= minDate && s.code === 'R');
    if (!stillR) continue;
    const prev = pendingMap.get(p.employee_id);
    if (!prev || p.date > prev) pendingMap.set(p.employee_id, p.date);
  }
  const pending_overtime_decisions = [...pendingMap].map(([employee_id, since]) => {
    const e = empById.get(employee_id);
    return { employee_id, label: e ? `${label(e)}${e.emp_code ? ` (${e.emp_code})` : ''}` : `#${employee_id}`, since };
  });
  const inDates = [...groups.values()].flat().filter((v) => v.kind === 'in').map((v) => v.row.date).sort();
  const driver_date = inDates[0] ?? null;
  const ask_drivers = driver_date !== null && (input.driverTypes ? input.driverTypes.some((t) => t.active) : true);

  // ── 5. Урьдчилсан харагдацын мөрүүд ──
  const conflictRows = new Set(conflicts.map((c) => c.src_row));
  const newRows = new Set(new_employees.flatMap((n) => n.src_rows));
  const opsByRow = new Map<number, StayOp[]>();
  for (const op of stay_ops) opsByRow.set(op.src_row, [...(opsByRow.get(op.src_row) ?? []), op]);
  const patchRows = new Set(employee_patches.map((p) => p.src_row));
  const diff: ImportDiffRow[] = rows.map((row) => {
    const m = matchByRow.get(row.src_row);
    const ops = opsByRow.get(row.src_row) ?? [];
    const status: ImportDiffRow['status'] = conflictRows.has(row.src_row)
      ? 'зөрчилтэй'
      : newRows.has(row.src_row)
        ? 'шинэ'
        : ops.length || patchRows.has(row.src_row)
          ? 'өөрчлөгдсөн'
          : 'өөрчлөлтгүй';
    return {
      src_row: row.src_row,
      status,
      employee_id: m?.employee_id ?? null,
      label: `${label(row)} · ${row.note} ${row.date}`,
      changed_dates: ops.length
        ? ops.map((op) => ({ date: op.date, old: op.old?.code ?? null, new: op.op === 'upsert' ? op.code : null }))
        : undefined,
    };
  });
  const count = (s: ImportDiffRow['status']) => diff.filter((d) => d.status === s).length;

  return {
    new_employees,
    employee_patches,
    events,
    stay_ops,
    conflicts,
    warnings,
    diff,
    summary: {
      rows: rows.length,
      added: count('шинэ'),
      changed: count('өөрчлөгдсөн'),
      unchanged: count('өөрчлөлтгүй'),
      conflicts: count('зөрчилтэй'),
    },
    pending_overtime_decisions,
    ask_drivers,
    driver_date,
  };
}
