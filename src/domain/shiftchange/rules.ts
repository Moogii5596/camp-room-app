// Ээлж солилцооны импортын дүрэм (PRD §2.9). Цэвэр TS: DB-ийн мөрүүдийг оролтоор авч,
// бичих «төлөвлөгөө» буцаана. Хуваариар R дүүргэх / хойших R хасах нь `src/domain/schedule` (A03-1)-ийн ажил:
// энд зөвхөн тухайн өдрийн код + ямар дүрэм хэрэглэхийг заана.
import type { EmployeeRow } from '../types/db';
import type { ImportConflict, IsoDate, ParsedShiftChangeRow, ShiftChangeKind } from '../types/api';
import { empCodeKey, nameKey } from './normalize';
import type { ShiftChangeNote } from './normalize';

// ───────────── note → төрөл ─────────────

export interface NoteMeaning {
  kind: ShiftChangeKind;
  /** stays-д бичих тухайн өдрийн код. OVERTIME → 'R' (сунгалт). */
  code: 'R1' | 'R2' | 'R3' | 'D1' | 'D2' | 'D3' | 'R';
}

export function noteMeaning(note: string): NoteMeaning {
  const n = note as ShiftChangeNote;
  if (n === 'OVERTIME') return { kind: 'overtime', code: 'R' };
  if (n === 'R1' || n === 'R2' || n === 'R3') return { kind: 'in', code: n };
  if (n === 'D1' || n === 'D2' || n === 'D3') return { kind: 'out', code: n };
  throw new Error(`Танигдаагүй note: ${note}`);
}

// ───────────── огноо ─────────────

/** 'YYYY-MM-DD' + n өдөр (UTC-д тооцно, цагийн бүсээс хамаарахгүй). */
export function addDays(date: IsoDate, n: number): IsoDate {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** 0 = Ням … 3 = Лхагва … 6 = Бямба */
export function weekday(date: IsoDate): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Ээлж солих өдөр (Лхагва, PRD §3). Хуваарийн тохиргооноос өөр өгч болно. */
export const DEFAULT_CHANGE_WEEKDAY = 3;

/** `date`-ээс хойших (тэр өдрийг оруулахгүй) дараагийн ээлж солих өдөр. */
export function nextChangeDay(date: IsoDate, changeWeekday = DEFAULT_CHANGE_WEEKDAY): IsoDate {
  const diff = (changeWeekday - weekday(date) + 7) % 7 || 7;
  return addDays(date, diff);
}

/**
 * OVERTIME: `date`-ээс дараагийн ээлж солих өдөр (Лхагва) хүртэл R — тэр Лхагваг оруулна (~7 хоног).
 * Жнь 2026-11-12 (Пүрэв) → 2026-11-18 (Лхагва); дараагийн солилцоонд out-д орвол Пүрэвт D1.
 */
export function overtimeUntil(date: IsoDate, changeWeekday = DEFAULT_CHANGE_WEEKDAY): IsoDate {
  return nextChangeDay(date, changeWeekday);
}

// ───────────── ажилтан тааруулах (PRD §2.8) ─────────────

export type EmployeeRef = Pick<EmployeeRow, 'id' | 'emp_code' | 'surname' | 'name'>;

export type MatchConflictKind =
  | 'duplicate_id' // нэг ID хоёр өөр нэртэй (файл дотор эсвэл DB-тэй)
  | 'ambiguous_name'; // ID-гүй, ижил овог нэртэй 2+ ажилтан → хэрэглэгч сонгоно

export interface MatchConflict {
  src_row: number;
  kind: MatchConflictKind;
  message: string;
  related_rows?: number[];
  candidate_ids?: number[];
}

export interface RowMatch {
  src_row: number;
  /** null = шинэ ажилтан (эсвэл зөрчилтэй) */
  employee_id: number | null;
  by: 'id' | 'name' | 'new' | 'conflict';
}

export interface MatchResult {
  matches: RowMatch[];
  conflicts: MatchConflict[];
}

const fullName = (e: { surname: string | null; name: string | null }) => `${e.surname ?? ''} ${e.name ?? ''}`.trim();

/**
 * Файлын мөр бүрийг одоогийн ажилтантай тааруулна:
 * 1) ID (эхний тэггүй) таарвал → тэр ажилтан; нэр зөрвөл `duplicate_id` зөрчил.
 * 2) ID-гүй → овог + нэр; 1 таарвал тэр, 2+ → `ambiguous_name`, 0 → шинэ.
 * 3) Файл дотор нэг ID хоёр өөр нэртэй → хоёулаа `duplicate_id`.
 */
export function matchEmployees(rows: ReadonlyArray<ParsedShiftChangeRow>, employees: ReadonlyArray<EmployeeRef>): MatchResult {
  const byCode = new Map<string, EmployeeRef>();
  const byName = new Map<string, EmployeeRef[]>();
  for (const e of employees) {
    const k = empCodeKey(e.emp_code);
    if (k != null && !byCode.has(k)) byCode.set(k, e);
    const nk = nameKey(e.surname, e.name);
    byName.set(nk, [...(byName.get(nk) ?? []), e]);
  }

  // Файл доторх ID → нэрс
  const fileIdNames = new Map<string, Map<string, number[]>>();
  for (const r of rows) {
    const k = empCodeKey(r.emp_code);
    if (k == null) continue;
    const names = fileIdNames.get(k) ?? new Map<string, number[]>();
    const nk = nameKey(r.surname, r.name);
    names.set(nk, [...(names.get(nk) ?? []), r.src_row]);
    fileIdNames.set(k, names);
  }

  const matches: RowMatch[] = [];
  const conflicts: MatchConflict[] = [];

  for (const r of rows) {
    const k = empCodeKey(r.emp_code);
    const label = fullName(r) || r.raw_id || `мөр ${r.src_row}`;

    if (k != null) {
      const names = fileIdNames.get(k)!;
      if (names.size > 1) {
        const related = [...names.values()].flat().filter((n) => n !== r.src_row);
        conflicts.push({
          src_row: r.src_row,
          kind: 'duplicate_id',
          message: `ID ${r.raw_id ?? r.emp_code} файлд өөр нэртэй давхардсан (${label}).`,
          related_rows: related,
        });
        matches.push({ src_row: r.src_row, employee_id: null, by: 'conflict' });
        continue;
      }
      const e = byCode.get(k);
      if (e) {
        if (nameKey(e.surname, e.name) !== nameKey(r.surname, r.name)) {
          conflicts.push({
            src_row: r.src_row,
            kind: 'duplicate_id',
            message: `ID ${e.emp_code}: бүртгэлд «${fullName(e)}», файлд «${label}».`,
            candidate_ids: [e.id],
          });
          matches.push({ src_row: r.src_row, employee_id: null, by: 'conflict' });
        } else {
          matches.push({ src_row: r.src_row, employee_id: e.id, by: 'id' });
        }
        continue;
      }
      // ID шинэ: нэрээр ID-гүй бүртгэлтэй хүнийг хайна (өмнө нь NEW байсан)
      const sameName = (byName.get(nameKey(r.surname, r.name)) ?? []).filter((x) => empCodeKey(x.emp_code) == null);
      if (sameName.length === 1) {
        matches.push({ src_row: r.src_row, employee_id: sameName[0].id, by: 'name' });
      } else {
        matches.push({ src_row: r.src_row, employee_id: null, by: 'new' });
      }
      continue;
    }

    const cands = byName.get(nameKey(r.surname, r.name)) ?? [];
    if (cands.length === 1) {
      matches.push({ src_row: r.src_row, employee_id: cands[0].id, by: 'name' });
    } else if (cands.length > 1) {
      conflicts.push({
        src_row: r.src_row,
        kind: 'ambiguous_name',
        message: `«${label}» нэртэй ${cands.length} ажилтан байна — аль нь болохыг сонгоно уу.`,
        candidate_ids: cands.map((c) => c.id),
      });
      matches.push({ src_row: r.src_row, employee_id: null, by: 'conflict' });
    } else {
      matches.push({ src_row: r.src_row, employee_id: null, by: 'new' });
    }
  }

  return { matches, conflicts };
}

/** API-ийн `ImportConflict` руу (ambiguous_name → duplicate_id ангилалд, related/candidate хадгална). */
export function toImportConflicts(conflicts: ReadonlyArray<MatchConflict>): ImportConflict[] {
  return conflicts.map((c) => ({
    src_row: c.src_row,
    kind: 'duplicate_id',
    message: c.message,
    related_rows: c.related_rows,
    employee_id: c.candidate_ids?.length === 1 ? c.candidate_ids[0] : undefined,
  }));
}

// ───────────── төлөвлөгөө ─────────────

/** Өрөөний шийдвэр (PRD §2.7 «Өрөө» багана). */
export type RoomDecision =
  | { mode: 'assign'; room_no: string } // бөглөсөн → тэр өрөөнд
  | { mode: 'keep' } // хоосон, хуучин ажилтан → өмнөх өрөөндөө
  | { mode: 'none' }; // хоосон, шинэ ажилтан → «Өрөөгүй ажилтан»

export type ShiftChangeAction =
  | {
      kind: 'in';
      src_row: number;
      employee_id: number | null; // null = шинээр үүсгэх
      date: IsoDate;
      code: 'R1' | 'R2' | 'R3';
      room: RoomDecision;
      /** Ирсэн өдрөөс хойш ээлжийнхээ явах өдрийн өмнөх өдөр хүртэл R (schedule, PRD §3 дүрэм 2). */
      fill: 'until_shift_departure';
    }
  | {
      kind: 'out';
      src_row: number;
      employee_id: number | null;
      date: IsoDate;
      code: 'D1' | 'D2' | 'D3';
      /** Явах өдрөөс хойших урьдчилсан R-ийг хасна (PRD §3 дүрэм 3). */
      clear_after: true;
    }
  | {
      kind: 'overtime';
      src_row: number;
      employee_id: number | null;
      /** R сунгах эхний өдөр (файлын date) */
      from: IsoDate;
      /** Сүүлийн R өдөр (дараагийн Лхагва, оруулна) */
      until: IsoDate;
    };

/** Ажилтанд шинэчлэх талбарууд (утас, хэлтэс — PRD §2.9). Шинэ ажилтанд бүх мэдээлэл. */
export interface EmployeePatch {
  src_row: number;
  employee_id: number | null;
  fields: Partial<Pick<EmployeeRow, 'emp_code' | 'raw_id' | 'surname' | 'name' | 'job_position' | 'shift_code' | 'phone' | 'department'>>;
}

export interface ShiftChangePlan {
  actions: ShiftChangeAction[];
  employee_patches: EmployeePatch[];
  /** Зөрчилтэй (тааруулж чадаагүй) тул төлөвлөгөөнд ороогүй мөрүүд */
  skipped_rows: number[];
  /** Шинээр үүсэх ажилтны тоо */
  new_employees: number;
}

export interface PlanOptions {
  changeWeekday?: number;
  /** Одоогийн ажилтнуудын утас/хэлтэс — өөрчлөгдсөнийг л patch болгоно */
  employees?: ReadonlyArray<Pick<EmployeeRow, 'id' | 'phone' | 'department'>>;
}

/**
 * Тааруулсан мөрүүдээс бичих төлөвлөгөө гаргана. Зөрчилтэй мөрийг (by='conflict') алгасна —
 * хэрэглэгч шийдсэний дараа (ImportResolution) дахин дуудна.
 */
export function planShiftChange(
  rows: ReadonlyArray<ParsedShiftChangeRow>,
  match: MatchResult,
  opts: PlanOptions = {},
): ShiftChangePlan {
  const bySrc = new Map(match.matches.map((m) => [m.src_row, m]));
  const current = new Map((opts.employees ?? []).map((e) => [e.id, e]));
  const actions: ShiftChangeAction[] = [];
  const employee_patches: EmployeePatch[] = [];
  const skipped_rows: number[] = [];
  let new_employees = 0;
  const newKeys = new Set<string>();

  for (const r of rows) {
    const m = bySrc.get(r.src_row);
    if (!m || m.by === 'conflict') {
      skipped_rows.push(r.src_row);
      continue;
    }
    const employee_id = m.employee_id;

    if (employee_id == null) {
      // Нэг файлд нэг шинэ хүн хоёр мөрөөр (ирэх + явах) байж болно — нэг удаа тоолно
      const key = empCodeKey(r.emp_code) ?? nameKey(r.surname, r.name);
      if (!newKeys.has(key)) {
        newKeys.add(key);
        new_employees++;
      }
      employee_patches.push({
        src_row: r.src_row,
        employee_id: null,
        fields: {
          emp_code: r.emp_code,
          raw_id: r.raw_id,
          surname: r.surname || null,
          name: r.name,
          job_position: r.job_position,
          shift_code: r.shift_code,
          phone: r.phone,
          department: r.department,
        },
      });
    } else {
      const cur = current.get(employee_id);
      const fields: EmployeePatch['fields'] = {};
      if (r.phone && r.phone !== cur?.phone) fields.phone = r.phone;
      if (r.department && r.department !== cur?.department) fields.department = r.department;
      if (Object.keys(fields).length) employee_patches.push({ src_row: r.src_row, employee_id, fields });
    }

    const meaning = noteMeaning(r.note);
    if (meaning.kind === 'in') {
      const room: RoomDecision = r.room_no
        ? { mode: 'assign', room_no: r.room_no }
        : employee_id == null
          ? { mode: 'none' }
          : { mode: 'keep' };
      actions.push({
        kind: 'in',
        src_row: r.src_row,
        employee_id,
        date: r.date,
        code: meaning.code as 'R1' | 'R2' | 'R3',
        room,
        fill: 'until_shift_departure',
      });
    } else if (meaning.kind === 'out') {
      actions.push({
        kind: 'out',
        src_row: r.src_row,
        employee_id,
        date: r.date,
        code: meaning.code as 'D1' | 'D2' | 'D3',
        clear_after: true,
      });
    } else {
      actions.push({
        kind: 'overtime',
        src_row: r.src_row,
        employee_id,
        from: r.date,
        until: overtimeUntil(r.date, opts.changeWeekday),
      });
    }
  }

  return { actions, employee_patches, skipped_rows, new_employees };
}

// ───────────── дараагийн импортод: сунгалтын шийдвэр ─────────────

export interface ExtendedEmployee {
  employee_id: number;
  label: string;
  /** Сунгалт эхэлсэн өдөр (өмнөх OVERTIME-ийн date) */
  since: IsoDate;
}

/**
 * PRD §2.9: өмнө сунгагдсан ажилтан энэ импортын явах (D*) болон OVERTIME жагсаалтад байхгүй бол
 * «дахин сунгах уу / буух уу» гэж асуух жагсаалт. (R-ээрээ үлдсэн эсэхийг дуудагч stays-ээс шүүнэ.)
 */
export function pendingOvertimeDecisions(
  previouslyExtended: ReadonlyArray<ExtendedEmployee>,
  plan: Pick<ShiftChangePlan, 'actions'>,
): ExtendedEmployee[] {
  const covered = new Set(
    plan.actions.filter((a) => a.kind === 'out' || a.kind === 'overtime').map((a) => a.employee_id),
  );
  return previouslyExtended.filter((e) => !covered.has(e.employee_id));
}
