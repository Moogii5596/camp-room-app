// Ирцийн файл уншигч (PRD §2.1–2.6, §2.8). Тор → ParsedAttendanceRow[] + асуудлын жагсаалт.
// Юу ч бичихгүй; DB-тэй харьцуулах (dry-run, зөрүү) — A02-3.
import type { ImportConflictKind, IsoDate, IsoMonth, ParsedAttendanceRow } from '../types/api';
import type { Cell, Grid, SheetGrid } from './grid';
import { daysInMonth, findAttendanceHeader, isoDate, parseMonthFromSheetName, type AttendanceHeader } from './detect';
import { cleanText, empCodeKey, nameKey, normalizeEmpCode, normalizeRoom, normalizeShiftCode, normalizeStayCode } from './normalize';

/** Анхны утга = migration seed (0002_seed.sql). Бодит утгыг DB-ээс (тохиргоо) дамжуулна. */
export const DEFAULT_STAY_CODES = ['R', 'R1', 'R2', 'R3', 'D1', 'D2', 'D3'] as const;
export const DEFAULT_SHIFT_CODES = ['A', 'B', 'C', 'D', 'N', 'NEW', 'W', 'S', 'BUS', 'Z'] as const;

export type ParseIssueKind = ImportConflictKind | 'day_out_of_month';

export interface ParseIssue {
  /** Excel-ийн мөрийн дугаар (1-ээс) */
  src_row: number;
  kind: ParseIssueKind;
  field: 'shift' | 'day' | 'id' | 'room';
  message: string;
  value?: string;
  date?: IsoDate;
  related_rows?: number[];
}

export interface SkippedRow {
  src_row: number;
  reason: 'blank';
}

export interface ParseAttendanceOptions {
  /** Хуудасны нэрээс уншиж чадахгүй үед хэрэглэгчийн сонгосон сар */
  month?: IsoMonth | null;
  stayCodes?: readonly string[];
  shiftCodes?: readonly string[];
  /** rooms.room_no — өгвөл байхгүй өрөөг 'unknown_room' болгоно */
  knownRooms?: readonly string[];
}

export interface ParseAttendanceResult {
  sheet_name: string;
  /** null = сарыг таньсангүй → хэрэглэгчээс асууна (rows хоосон) */
  month: IsoMonth | null;
  rows: ParsedAttendanceRow[];
  skipped: SkippedRow[];
  issues: ParseIssue[];
  /** Файлын доод хэсгийн өдрийн нийт: код (R, R1, …, TOTAL) → огноо → тоо. Тулгалтад. */
  footer_totals: Record<string, Record<IsoDate, number>>;
}

export class AttendanceParseError extends Error {}

/** ID нүд: форматаар угтвар/тэг харуулсан бол (w = «02103», «X17169») түүнийг, үгүй бол бодит утгыг. */
function idCellValue(cell: Cell | null): unknown {
  if (!cell) return null;
  if (typeof cell.v === 'number' && cell.w && /^[A-Za-z]{0,2}\d+$/.test(cell.w.trim())) return cell.w.trim();
  return cell.v;
}

const v = (row: Array<Cell | null>, c: number) => (c >= 0 ? (row[c]?.v ?? null) : null);

function isFooterRow(row: Array<Cell | null>, h: AttendanceHeader): boolean {
  if (v(row, h.room) != null || v(row, h.shift) != null || v(row, h.id) != null) return false;
  for (const c of h.days.values()) if (typeof v(row, c) === 'number') return true;
  const label = `${cleanText(v(row, h.surname)) ?? ''}`.toUpperCase();
  return label === 'TOTAL' || label === 'RESIDENCE' || label.startsWith('TRAVEL');
}

export function parseAttendanceGrid(sheet: SheetGrid, opts: ParseAttendanceOptions = {}): ParseAttendanceResult {
  const grid: Grid = sheet.grid;
  const h = findAttendanceHeader(grid);
  if (!h) throw new AttendanceParseError('Ирцийн файлын толгой олдсонгүй (Shift, ID, Овог, Нэр, 1–31).');
  const month = opts.month ?? parseMonthFromSheetName(sheet.name);
  const result: ParseAttendanceResult = { sheet_name: sheet.name, month, rows: [], skipped: [], issues: [], footer_totals: {} };
  if (!month) return result;

  const stayCodes = new Set(opts.stayCodes ?? DEFAULT_STAY_CODES);
  const shiftCodes = new Set(opts.shiftCodes ?? DEFAULT_SHIFT_CODES);
  const rooms = opts.knownRooms ? new Set(opts.knownRooms) : null;
  const lastDay = daysInMonth(month);
  let inFooter = false;

  for (let r = h.row + 1; r < grid.length; r++) {
    const row = grid[r] ?? [];
    const src_row = r + 1;
    if (row.length === 0) continue;

    if (inFooter || isFooterRow(row, h)) {
      inFooter = true;
      readFooter(row, h, month, lastDay, result.footer_totals);
      continue;
    }

    const { emp_code, raw_id } = normalizeEmpCode(idCellValue(row[h.id] ?? null));
    const surname = cleanText(v(row, h.surname));
    const name = cleanText(v(row, h.name));
    if (surname == null && name == null && emp_code == null && raw_id == null) {
      if ([...h.days.values()].some((c) => v(row, c) != null) || v(row, h.room) != null) {
        result.skipped.push({ src_row, reason: 'blank' });
      }
      continue;
    }

    const { room_no, raw_room } = normalizeRoom(v(row, h.room));
    const shift_code = normalizeShiftCode(v(row, h.shift));
    if (shift_code != null && !shiftCodes.has(shift_code)) {
      result.issues.push({
        src_row, kind: 'unknown_code', field: 'shift', value: shift_code,
        message: `Танигдаагүй ээлжийн код «${shift_code}» — тохиргоонд нэмэх эсвэл засах`,
      });
    }
    if (room_no != null && rooms && !rooms.has(room_no)) {
      result.issues.push({
        src_row, kind: 'unknown_room', field: 'room', value: room_no,
        message: `${room_no} өрөө өрөөний жагсаалтад алга — автоматаар нэмэх үү?`,
      });
    }

    const days: Record<IsoDate, string> = {};
    for (const [day, c] of h.days) {
      const code = normalizeStayCode(v(row, c));
      if (code == null) continue;
      if (day > lastDay) {
        result.issues.push({
          src_row, kind: 'day_out_of_month', field: 'day', value: code,
          message: `${day}-ны өдөр ${month} сард байхгүй («${code}») — алгаслаа`,
        });
        continue;
      }
      const date = isoDate(month, day);
      days[date] = code;
      if (!stayCodes.has(code)) {
        result.issues.push({
          src_row, kind: 'unknown_code', field: 'day', value: code, date,
          message: `${date}: танигдаагүй өдрийн код «${code}»`,
        });
      }
    }

    result.rows.push({
      src_row,
      room_no,
      raw_room,
      shift_code,
      emp_code,
      raw_id,
      surname: surname ?? '',
      name: name ?? '',
      job_position: cleanText(v(row, h.position)),
      days,
    });
  }

  result.issues.push(...findDuplicateIds(result.rows));
  return result;
}

function readFooter(
  row: Array<Cell | null>, h: AttendanceHeader, month: IsoMonth, lastDay: number,
  out: Record<string, Record<IsoDate, number>>,
) {
  let code: string | null = null;
  for (let c = Math.max(h.position, h.name); c >= 0 && code == null; c--) {
    const s = normalizeStayCode(v(row, c));
    if (s && (DEFAULT_STAY_CODES as readonly string[]).includes(s)) code = s;
    else if (s === 'TOTAL') code = 'TOTAL';
  }
  if (!code || out[code]) return;
  const totals: Record<IsoDate, number> = {};
  for (const [day, c] of h.days) {
    const n = v(row, c);
    if (day <= lastDay && typeof n === 'number') totals[isoDate(month, day)] = n;
  }
  out[code] = totals;
}

/** §2.8.5: нэг ID (эхний тэггүй) хоёр өөр нэртэй → зөрчил. Ижил нэртэй давхардал → мөн зөрчил (давхардсан мөр). */
export function findDuplicateIds(rows: ParsedAttendanceRow[]): ParseIssue[] {
  const byKey = new Map<string, ParsedAttendanceRow[]>();
  for (const row of rows) {
    const k = empCodeKey(row.emp_code);
    if (k == null) continue;
    const list = byKey.get(k);
    if (list) list.push(row);
    else byKey.set(k, [row]);
  }
  const issues: ParseIssue[] = [];
  for (const list of byKey.values()) {
    if (list.length < 2) continue;
    const names = new Set(list.map((x) => nameKey(x.surname, x.name)));
    const related = list.map((x) => x.src_row);
    for (const row of list) {
      issues.push({
        src_row: row.src_row, kind: 'duplicate_id', field: 'id', value: row.emp_code ?? undefined,
        related_rows: related.filter((n) => n !== row.src_row),
        message: names.size > 1
          ? `ID ${row.emp_code} өөр нэртэй мөрөнд давхардсан (мөр ${related.join(', ')})`
          : `ID ${row.emp_code} давхардсан мөр (мөр ${related.join(', ')})`,
      });
    }
  }
  return issues;
}

/** Файлаас өдөр × код тоолно (§2.2) — footer_totals-тай тулгах. */
export function countDailyCodes(rows: ParsedAttendanceRow[]): Record<string, Record<IsoDate, number>> {
  const out: Record<string, Record<IsoDate, number>> = {};
  for (const row of rows) {
    for (const [date, code] of Object.entries(row.days)) {
      const byDate = (out[code] ??= {});
      byDate[date] = (byDate[date] ?? 0) + 1;
    }
  }
  return out;
}
