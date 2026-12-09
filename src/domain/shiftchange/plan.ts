// Ээлж солилцооны импортын дүрэм (PRD §2.9, §3) → бичих төлөвлөгөө. Цэвэр функц: юу ч бичихгүй.
// Dry-run = planShiftChange(уншсан мөрүүд). Commit = шийдвэрээр (skip / edit / overwrite) мөрүүдийг засаад дахин дуудаж,
// гарсан ops-ыг нэг db.batch()-аар (+ change_log) бичнэ.
//
// Дүрэм (хэрэглэгч баталсан 2026-12-09):
//  - R1/R2/R3 (in): тэр өдөр тэр код; дараагийн өдрөөс ӨӨРИЙН ээлжийн явах өдрийн өмнөх өдөр хүртэл R (planned).
//    Ээлж нь хуваарьгүй (NEW, N, …) бол тэр өдөр хуваариараа ирж буй ээлжийн явах өдрөөр. Явах өдрийн D1-ийг
//    тавихгүй — «out» файлаар орно.
//  - D1/D2/D3 (out): тэр өдөр тэр код; хойших дараалсан R-ийг хасна.
//  - OVERTIME: тэр өдрөөс дараагийн ээлж солих (ирэх) өдөр хүртэл (орно) R; түүний дараах явах өдөр D1 —
//    StayPlanner.extend үүнийг үүсгэдэггүй тул planned=1 (төлөвлөсөн) явалт гэж тусад нь нэмнэ; дараагийн
//    солилцоогоор баталгаажих эсвэл сунгах/буухыг асууна.
//  - Өрөө бөглөсөн → тэр өрөөнд; хоосон → өмнөх өрөөндөө; шинэ ажилтан өрөөгүй → «Өрөөгүй ажилтан» (room_no=null).
//  - Гараар (source='гараар') зассан өдрийг дарахгүй (StayPlanner — нэг газар) → manual_edit_differs зөрчил
//    (overwrite_manual_rows-оор дарна).
//  - Утас, хэлтсийг ажилтанд шинэчилнэ; ID-гүй ажилтанд жинхэнэ ID орвол онооно.
//  - Байгаа ажилтны shift_code-ыг АВТОМАТААР СОЛИХГҮЙ (хэрэглэгч 2026-12-09) → `shift_code_changes` (codes.ts);
//    commit нь хэрэглэгчийн «солих» сонголтыг л бичнэ. Шинэ ажилтан файлын кодоор үүснэ. Stays төлөвлөлт файлын
//    мөрийн кодыг дагана (`row.shift_code ?? emp.shift_code`).
// Мөчлөг, R бөглөх/хасах = `src/domain/schedule` (StayPlanner); ID/нэр = `src/domain/import`.
import { empCodeKey } from '../import';
import { overtimeWindow } from '../rules/overtime';
import {
  AUTO,
  departureForArrival,
  isArrivalCode,
  isDepartureCode,
  shiftsArrivingOn,
  StayPlanner,
  type DayStay as PlannerDay,
  type ShiftSchedule,
} from '../schedule';
import type { ImportConflictKind, ImportDiffRow, IsoDate, ParsedShiftChangeRow, ShiftCodeChange } from '../types/api';
import type { EmployeeRow, NewEmployee, RoomRow, ShiftChangeKind, ShiftCodeRow, StayRow, StaySource } from '../types/db';
import { pickFileShiftCode, shiftCodeChangeFor } from './codes';
import { matchShiftChangeRows, type MatchResult } from './match';
import { normalizeNote, noteKind } from './normalize';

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
  /** shift_schedule (тохиргоо) — ээлж солих өдрийг (Лхагва) эндээс, кодод хатуу бичихгүй */
  schedules: readonly ShiftSchedule[];
  shiftCodes: readonly Pick<ShiftCodeRow, 'code' | 'has_schedule' | 'active'>[];
  rooms: readonly Pick<RoomRow, 'room_no' | 'active'>[];
  /** Холбогдох ажилтнуудын одоогийн stays (файлын огнооноос ~45 хоног өмнө — ~60 хоног хойш) */
  stays: readonly PlanStay[];
  /** Өмнөх импортуудын OVERTIME (shift_changes kind='overtime') — сунгалт хараахан дуусаагүй */
  previousOvertime?: readonly { employee_id: number; date: IsoDate }[];
  driverTypes?: readonly { active: 0 | 1 }[];
  /** Хэрэглэгч «дарах» гэж шийдсэн мөрүүд: гараар зассан өдрийг ч дарна */
  overwrite_manual_rows?: readonly number[];
  /** Урьдчилан тооцсон тааруулалт (заавал биш) */
  match?: MatchResult;
  /** `choose_employee` шийдвэр: ambiguous мөрийг хэрэглэгчийн сонгосон ажилтантай холбоно */
  chosen_employees?: readonly { src_row: number; employee_id: number }[];
}

export type ShiftChangeConflictKind = ImportConflictKind | 'bad_date' | 'missing_name';

export interface ShiftChangeConflict {
  src_row: number;
  kind: ShiftChangeConflictKind;
  message: string;
  date?: IsoDate;
  employee_id?: number;
  related_rows?: number[];
  candidates?: Array<{ employee_id: number; label: string }>;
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

/** shift_code энд ОРОХГҮЙ — `ShiftChangePlan.shift_code_changes` + хэрэглэгчийн сонголтоор л. */
export type EmployeePatch = Partial<Pick<EmployeeRow, 'emp_code' | 'raw_id' | 'phone' | 'department'>>;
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

export type ShiftChangeStayOp =
  | (EmployeeRef & {
      op: 'upsert';
      src_row: number;
      date: IsoDate;
      code: string;
      room_no: string | null;
      raw_room: string | null;
      planned: 0 | 1;
      /** Файлын код (R1, D1, OVERTIME-ийн эхний өдөр) = 'ээлж солилцоо'; бөглөсөн R / төлөвлөсөн D1 = 'автомат' */
      source: StaySource;
      old: DayStay | null;
    })
  | (EmployeeRef & { op: 'delete'; src_row: number; date: IsoDate; old: DayStay });

export interface ShiftChangePlan {
  new_employees: NewEmployeePlan[];
  employee_patches: EmployeePatchPlan[];
  /** Байгаа ажилтны ээлжийн кодын зөрүү (ажилтан бүрт нэг, employee_id-аар өсөхөөр) — автоматаар бичихгүй */
  shift_code_changes: ShiftCodeChange[];
  events: ShiftChangeEventPlan[];
  stay_ops: ShiftChangeStayOp[];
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
  const chosen = new Map((input.chosen_employees ?? []).filter((c) => empById.has(c.employee_id)).map((c) => [c.src_row, c.employee_id]));
  for (const [src_row, employee_id] of chosen) matchByRow.set(src_row, { src_row, employee_id, new_key: null, by: 'id' });
  for (const c of match.conflicts) if (!chosen.has(c.src_row)) conflicts.push({ ...c });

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
  const shift_code_changes: ShiftCodeChange[] = [];
  const firstNonNull = <T>(list: ValidRow[], f: (r: ParsedShiftChangeRow) => T | null) => {
    for (const v of list) {
      const x = f(v.row);
      if (x !== null && x !== undefined && x !== '') return { value: x, src_row: v.row.src_row };
    }
    return null;
  };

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
          shift_code: pickFileShiftCode(list.map((v) => v.row), (c) => knownShift.has(c))?.value ?? null,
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
    const sc = shiftCodeChangeFor(
      emp,
      `${label(emp)}${emp.emp_code ? ` (${emp.emp_code})` : ''}`,
      list.map((v) => v.row),
      (c) => knownShift.has(c),
    );
    if (sc) shift_code_changes.push(sc);
    if (Object.keys(patch).length) employee_patches.push({ employee_id: emp.id, src_row, patch, old });
  }

  // ── 3. Өдрийн кодууд — StayPlanner (src/domain/schedule) дээр ──
  const staysByEmp = new Map<number, Map<IsoDate, DayStay>>();
  for (const s of input.stays) {
    const m = staysByEmp.get(s.employee_id) ?? new Map<IsoDate, DayStay>();
    m.set(s.date, { room_no: s.room_no, raw_room: s.raw_room, code: s.code, source: s.source, planned: s.planned });
    staysByEmp.set(s.employee_id, m);
  }
  const stay_ops: ShiftChangeStayOp[] = [];

  for (const [, list] of groups) {
    const ref = list[0].ref;
    const emp = ref.employee_id !== null ? empById.get(ref.employee_id) : undefined;
    const orig = (ref.employee_id !== null && staysByEmp.get(ref.employee_id)) || new Map<IsoDate, DayStay>();
    const planner = new StayPlanner([...orig].map(([date, s]) => ({ date, ...s, raw_room: s.raw_room ?? null })));
    const who = emp ? label(emp) : label(list[0].row);
    const touched = new Map<IsoDate, number>();
    const skippedSeen = new Set<IsoDate>();

    /** Нэг мөрийн үйлдлийг хэрэглээд өөрчлөгдсөн өдрүүдийг тэр мөрт, гараар зассанаас алгассаныг зөрчил болгоно. */
    const apply = (src_row: number, op: (force: boolean) => void) => {
      const before = new Map(planner.snapshot().map((d) => [d.date, d]));
      op(overwriteRows.has(src_row));
      const after = new Map(planner.snapshot().map((d) => [d.date, d]));
      for (const d of new Set([...before.keys(), ...after.keys()])) if (before.get(d) !== after.get(d)) touched.set(d, src_row);
      for (const sk of planner.result().skipped) {
        if (skippedSeen.has(sk.date)) continue;
        skippedSeen.add(sk.date);
        conflicts.push({
          src_row,
          kind: 'manual_edit_differs',
          date: sk.date,
          employee_id: ref.employee_id ?? undefined,
          message: `${who}, ${sk.date}: гараар «${sk.existing.code}» гэж зассан, файлаар «${sk.wanted ?? 'хоосон'}» — дарах уу?`,
        });
      }
    };

    const ordered = [...list].sort((a, b) =>
      a.row.date === b.row.date ? KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.row.src_row - b.row.src_row : a.row.date < b.row.date ? -1 : 1,
    );
    for (const { row, kind, note } of ordered) {
      const d = row.date;
      const room_no = row.room_no ?? undefined; // хоосон → StayPlanner өмнөх өрөөг авна
      if (kind === 'in') {
        const shift = row.shift_code ?? emp?.shift_code ?? null;
        // Хуваарьгүй ээлж (NEW, N, …) → тэр өдөр хуваариараа ирж буй ээлжийн явах өдрөөр
        const sched =
          (shift && scheduleByCode.get(shift)) || shiftsArrivingOn(schedules, d).map((c) => scheduleByCode.get(c)!)[0] || null;
        if (!sched) warnings.push(`Мөр ${row.src_row}: ${who} — ээлж «${shift ?? ''}» хуваарьгүй, ${d} нь ээлж ирэх өдөр биш → зөвхөн ${note}.`);
        const code = isArrivalCode(note) ? note : 'R1';
        apply(row.src_row, (force) =>
          planner.arrive({ date: d, code, source: SHIFT_CHANGE_SOURCE, room_no, force, departure: sched ? departureForArrival(sched, d) : null }),
        );
      } else if (kind === 'out') {
        const code = isDepartureCode(note) ? note : 'D1';
        apply(row.src_row, (force) => planner.depart({ date: d, code, source: SHIFT_CHANGE_SOURCE, room_no, force }));
      } else {
        // Сунгалтын хугацаа (ээлж солих өдөр хүртэл + төлөвлөсөн D1) = rules/overtime (сунгах шийдвэртэй нэг тооцоо)
        const win = overtimeWindow(schedules, d);
        if (!win) {
          warnings.push(`Мөр ${row.src_row}: ${who} — ээлжийн хуваарь тохируулаагүй, OVERTIME-ийг зөвхөн ${d}-нд.`);
          apply(row.src_row, (force) => planner.extend({ from: d, until: d, source: SHIFT_CHANGE_SOURCE, room_no, force }));
          continue;
        }
        apply(row.src_row, (force) => {
          planner.extend({ from: d, until: win.until, source: SHIFT_CHANGE_SOURCE, room_no, force });
          // extend нь явалтыг үүсгэдэггүй → дараагийн явах өдрийн D1-ийг төлөвлөсөн (planned=1, автомат) гэж нэмнэ
          planner.depart({ date: win.leave, code: 'D1', source: AUTO, planned: 1, force });
        });
      }
    }

    // ── өөрчлөлт → ops. Код, өрөө ижил бол хуучин мөрийг хөндөхгүй (импортын R1-ийг файл баталсан г.м.) ──
    const work = new Map<IsoDate, PlannerDay>(planner.snapshot().map((x) => [x.date, x]));
    for (const date of [...new Set([...orig.keys(), ...work.keys()])].sort()) {
      const a = orig.get(date);
      const b = work.get(date);
      if (!b) {
        stay_ops.push({ ...ref, op: 'delete', src_row: touched.get(date)!, date, old: a! });
      } else if (!a || a.code !== b.code || a.room_no !== b.room_no) {
        stay_ops.push({
          ...ref,
          op: 'upsert',
          src_row: touched.get(date)!,
          date,
          code: b.code,
          room_no: b.room_no,
          raw_room: b.raw_room,
          planned: b.planned,
          source: b.source,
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
  const opsByRow = new Map<number, ShiftChangeStayOp[]>();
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
    shift_code_changes: shift_code_changes.sort((a, b) => a.employee_id - b.employee_id),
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
