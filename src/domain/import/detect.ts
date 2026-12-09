// Файлын төрлийг толгойн мөрөөр таних (PRD §2: файлын нэр хамаагүй), сарыг хуудасны нэрээс.
import type { ImportFileKind, IsoMonth } from '../types/api';
import { cleanText } from './normalize';
import type { Grid, SheetGrid } from './grid';

export interface AttendanceHeader {
  row: number;
  room: number;
  shift: number;
  id: number;
  surname: number;
  name: number;
  position: number;
  /** өдөр (1–31) → баганын индекс */
  days: Map<number, number>;
}

const lower = (v: unknown) => (cleanText(v) ?? '').toLocaleLowerCase('mn');

function findCol(labels: string[], test: (s: string) => boolean, from = 0): number {
  for (let i = from; i < labels.length; i++) if (test(labels[i])) return i;
  return -1;
}

/** Ирцийн толгой: Shift, ID, Овог, Нэр, Албан тушаал ба 1–31 (≥28) багана. Эхний 15 мөрөөс хайна. */
export function findAttendanceHeader(grid: Grid): AttendanceHeader | null {
  for (let r = 0; r < Math.min(grid.length, 15); r++) {
    const row = grid[r] ?? [];
    const labels = row.map((c) => lower(c?.v));
    const shift = findCol(labels, (s) => s === 'shift' || s === 'ээлж');
    const id = findCol(labels, (s) => s === 'id');
    const surname = findCol(labels, (s) => s.includes('овог'));
    const name = findCol(labels, (s) => s.endsWith('нэр') && !s.includes('овог'));
    const position = findCol(labels, (s) => s.includes('тушаал'));
    if (shift < 0 || id < 0 || surname < 0 || name < 0) continue;
    const days = new Map<number, number>();
    for (let c = 0; c < row.length; c++) {
      const v = row[c]?.v;
      const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,2}$/.test(v.trim()) ? Number(v) : NaN;
      if (Number.isInteger(n) && n >= 1 && n <= 31 && !days.has(n) && c > name) days.set(n, c);
    }
    if (days.size < 28) continue;
    let room = findCol(labels, (s) => s === 'өрөө' || s === 'room' || s.startsWith('өрөөний'));
    if (room < 0 || room > shift) room = shift - 1; // A багананд толгойгүй (жнь 716)
    return { row: r, room, shift, id, surname, name, position, days };
  }
  return null;
}

/** Ээлж солилцооны толгой (§2.7): ID, note, date баганатай. */
export function findShiftChangeHeaderRow(grid: Grid): number {
  for (let r = 0; r < Math.min(grid.length, 15); r++) {
    const labels = (grid[r] ?? []).map((c) => lower(c?.v));
    if (labels.includes('id') && labels.includes('note') && labels.includes('date')) return r;
  }
  return -1;
}

export interface DetectedSheet {
  kind: ImportFileKind;
  sheet: SheetGrid;
  headerRow: number;
}

/** Хуудсуудаас эхний танигдсаныг буцаана; аль нь ч биш бол null. */
export function detectFileKind(sheets: SheetGrid[]): DetectedSheet | null {
  for (const sheet of sheets) {
    const h = findAttendanceHeader(sheet.grid);
    if (h) return { kind: 'attendance', sheet, headerRow: h.row };
    const s = findShiftChangeHeaderRow(sheet.grid);
    if (s >= 0) return { kind: 'shiftchange', sheet, headerRow: s };
  }
  return null;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** «2026 November», «Nov 2026», «2026-11», «2026.11», «2026 оны 11 сар», «11-р сар 2026» → '2026-11'. */
export function parseMonthFromSheetName(sheetName: string): IsoMonth | null {
  const s = sheetName.trim().toLowerCase();
  const year = /(20\d{2})/.exec(s)?.[1];
  if (!year) return null;
  let month: number | null = null;
  for (const [k, n] of Object.entries(MONTHS)) {
    if (new RegExp(`\\b${k}[a-z]*\\b`).test(s)) {
      month = n;
      break;
    }
  }
  if (month == null) {
    const rest = s.replace(year, ' ');
    const m = /(?:^|\D)(\d{1,2})(?:\D|$)/.exec(rest);
    if (m) month = Number(m[1]);
  }
  if (month == null || month < 1 || month > 12) return null;
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function daysInMonth(month: IsoMonth): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export const isoDate = (month: IsoMonth, day: number) => `${month}-${String(day).padStart(2, '0')}`;
