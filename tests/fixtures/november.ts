// Shared November fixtures (A09-1): the real attendance file read once through the public domain parser, plus an
// independent raw read of what Excel itself computed (cached cell values) — the bottom per-day rows (622–628),
// the per-row code/meal columns (AL–AV) and their column-total row (621). Seed codes come from 0002_seed.sql.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as XLSX from 'xlsx';
import { parseAttendanceFile, type ParseAttendanceResult } from '../../src/domain/import';
import { readShiftChangeFile, type ShiftChangeParseResult } from '../../src/domain/shiftchange';
import type { ParsedAttendanceRow } from '../../src/domain/types/api';
import { seedShiftSchedule, seedStayCodes, type SeedShiftSchedule, type SeedStayCode } from './seed';

export const MONTH = '2026-11';
export const LAST_DAY = 30;
export const ATTENDANCE_PATH = resolve(process.cwd(), 'docs/Өрөө бүртгэл.xlsx');
export const SHIFT_CHANGE_PATH = resolve(process.cwd(), 'docs/ShiftChange.xlsx');
export const SHEET = '2026 November';

export const iso = (d: number) => `${MONTH}-${String(d).padStart(2, '0')}`;
export const DATES: string[] = Array.from({ length: LAST_DAY }, (_, i) => iso(i + 1));

export type CodeByDate = Record<string, Record<string, number>>; // code → date → count

/** What Excel computed, read as cached values (no recalculation). */
export interface ExcelBottom {
  /** 1-based sheet row of each bottom row, keyed by code ('R', 'R2', 'R1', 'D3', 'D2', 'D1', 'TOTAL') */
  rowOf: Record<string, number>;
  /** code → date → per-day COUNTIF value (days 1–30; day 31 column is ignored for November) */
  perDay: CodeByDate;
  /** Legend column E («3 meal», «2 meal», «1 meal») → meals per code as the file states it */
  mealsLabel: Record<string, number>;
  /** 1-based row of the column-total row under the employees (SUM of AL..AV) */
  totalsRow: number;
  /** Header of AL..AV («R», «R2», …, «Ор хоног», «Өглөөний хоол», …) → cached column total (row 621) */
  columnTotals: Record<string, number>;
  /** Employee rows (1-based) with no per-row AL..AV formulas — they are missing from row 621's sums */
  rowsWithoutTotals: number[];
  /** Employee row (1-based) → header → cached per-row value (AL..AV), only rows that have them */
  perRow: Map<number, Record<string, number>>;
}

export interface NovemberFixture {
  parsed: ParseAttendanceResult;
  excel: ExcelBottom;
  stayCodes: SeedStayCode[];
  schedule: SeedShiftSchedule[];
  shiftChange: ShiftChangeParseResult;
}

const cellV = (ws: XLSX.WorkSheet, r: number, c: number): unknown => ws[XLSX.utils.encode_cell({ r, c })]?.v;
const text = (v: unknown) => (v == null ? '' : String(v).trim());

function readExcelBottom(wb: XLSX.WorkBook, stayCodes: readonly string[]): ExcelBottom {
  const ws = wb.Sheets[SHEET];
  if (!ws) throw new Error(`sheet «${SHEET}» missing`);
  const range = XLSX.utils.decode_range(ws['!ref']!);
  const maxCol = Math.min(range.e.c, 60); // the sheet's !ref spans to XDD — only A..BH carries data
  const header = 0;
  const dayCol = new Map<number, number>();
  const sumCol = new Map<string, number>();
  for (let c = 0; c <= maxCol; c++) {
    const v = cellV(ws, header, c);
    if (typeof v === 'number' && v >= 1 && v <= 31) dayCol.set(v, c);
    else if (dayCol.size === 31 && text(v)) sumCol.set(text(v), c);
  }
  const firstDayCol = Math.min(...dayCol.values());
  const sumCols = [...sumCol.values()];

  const out: ExcelBottom = {
    rowOf: {}, perDay: {}, mealsLabel: {}, totalsRow: 0, columnTotals: {}, rowsWithoutTotals: [], perRow: new Map(),
  };
  for (let r = header + 1; r <= range.e.r; r++) {
    const idEmpty = !text(cellV(ws, r, 1)) && !text(cellV(ws, r, 2));
    if (!out.totalsRow && idEmpty && !text(cellV(ws, r, 3)) && typeof cellV(ws, r, sumCols[0]) === 'number') {
      out.totalsRow = r + 1;
      for (const [h, c] of sumCol) out.columnTotals[h] = Number(cellV(ws, r, c));
      continue;
    }
    if (!out.totalsRow) {
      // employee row
      if (!text(cellV(ws, r, 2)) && !text(cellV(ws, r, 3)) && !text(cellV(ws, r, 4))) continue;
      if (cellV(ws, r, sumCols[0]) === undefined) out.rowsWithoutTotals.push(r + 1);
      else out.perRow.set(r + 1, Object.fromEntries([...sumCol].map(([h, c]) => [h, Number(cellV(ws, r, c))])));
      continue;
    }
    if (!idEmpty) continue;
    let code: string | null = null;
    let meals: number | null = null;
    for (let c = 0; c < firstDayCol; c++) {
      const t = text(cellV(ws, r, c)).toUpperCase();
      if (stayCodes.includes(t) || t === 'TOTAL') code = t;
      const m = /^(\d)\s*MEAL$/.exec(t);
      if (m) meals = Number(m[1]);
    }
    if (!code || out.rowOf[code]) continue;
    out.rowOf[code] = r + 1;
    if (meals != null) out.mealsLabel[code] = meals;
    const byDate: Record<string, number> = {};
    for (const [d, c] of dayCol) if (d <= LAST_DAY) byDate[iso(d)] = Number(cellV(ws, r, c) ?? 0);
    out.perDay[code] = byDate;
  }
  return out;
}

let cached: NovemberFixture | null = null;

/** Loads everything once per test file (vitest isolates modules per file). */
export function november(): NovemberFixture {
  if (cached) return cached;
  const bytes = readFileSync(ATTENDANCE_PATH);
  const stayCodes = seedStayCodes();
  const parsed = parseAttendanceFile(bytes, { stayCodes: stayCodes.map((s) => s.code) });
  const excel = readExcelBottom(XLSX.read(bytes, { type: 'buffer' }), stayCodes.map((s) => s.code));
  const shiftChange = readShiftChangeFile(readFileSync(SHIFT_CHANGE_PATH));
  cached = { parsed, excel, stayCodes, schedule: seedShiftSchedule(), shiftChange };
  return cached;
}

export const attendanceBytes = (): Uint8Array => new Uint8Array(readFileSync(ATTENDANCE_PATH));

/** Local per-day count (deliberately not countDailyCodes, so the import is checked independently). */
export function countByDay(rows: ReadonlyArray<Pick<ParsedAttendanceRow, 'days'>>): CodeByDate {
  const out: CodeByDate = {};
  for (const row of rows) {
    for (const [date, code] of Object.entries(row.days)) {
      const m = (out[code] ??= {});
      m[date] = (m[date] ?? 0) + 1;
    }
  }
  return out;
}

export const get = (t: CodeByDate, code: string, date: string) => t[code]?.[date] ?? 0;
export const sumCode = (t: CodeByDate, code: string) => Object.values(t[code] ?? {}).reduce((a, b) => a + b, 0);
