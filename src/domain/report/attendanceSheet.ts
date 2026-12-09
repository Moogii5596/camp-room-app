// «Ирц» хуудас — эх ирцийн файлтай ижил бүтэц (PRD §2.1, §6.1) → дахин импорт хийж болно.
// A–F: өрөө, Shift, ID, овог, нэр, албан тушаал; G–AK: 1–31; дараа нь кодын тоо, Total, ор хоног, хоол.
// Доор: баганын нийт мөр, өдөр бүрийн кодын тоо (Овог/Нэр/ID хоосон → импорт алгасна).
import type { AttendanceReportResponse, IsoMonth } from '../types/api';
import { COUNT_FMT, col, finish, plus, setNum, setRoom, setStr, type Sheet } from './cells';
import { MEAL_COLUMNS, orderCodes, type StayCodeFlags } from './codes';

export type AttendanceReportRow = AttendanceReportResponse['rows'][number] & {
  /** ID-гүй мөрийн тэмдэг (NEW11.04, ШИНЭ) — emp_code null үед ID баганад */
  raw_id?: string | null;
  /** Танигдаагүй өрөөний эх утга — room_no null үед өрөөний баганад */
  raw_room?: string | null;
};
export interface AttendanceReportInput extends Omit<AttendanceReportResponse, 'rows'> {
  rows: AttendanceReportRow[];
}

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** '2026-11' → '2026 November' (импорт сарыг хуудасны нэрээс уншина, PRD §2) */
export function attendanceSheetName(month: IsoMonth): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m || +m[2] < 1 || +m[2] > 12) throw new Error(`Сар буруу: ${month}`);
  return `${m[1]} ${MONTHS_EN[+m[2] - 1]}`;
}

export function daysInMonth(month: IsoMonth): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export const DAY_COL0 = 6; // G
const DAY_COLS = 31; // G..AK — сар богино ч 31 багана (загвар)
const HEADER = ['Өрөө', 'Shift', 'ID', 'Овог', 'Нэр', 'Албан тушаал'];
const WIDTHS_A_F = [6, 6, 8, 16, 16, 24];

export function buildAttendanceSheet(report: AttendanceReportInput, stayCodes: readonly StayCodeFlags[]): Sheet {
  const { month, rows } = report;
  const nDays = daysInMonth(month);
  const dates = Array.from({ length: nDays }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);

  const seen = new Set<string>();
  for (const r of rows) for (const d of dates) if (r.days[d]) seen.add(r.days[d]);
  const codes = orderCodes(stayCodes, seen);

  const cCode0 = DAY_COL0 + DAY_COLS; // AL
  const cTotal = cCode0 + codes.length;
  const cMeal0 = cTotal + 1;
  const lastCol = cMeal0 + MEAL_COLUMNS.length - 1;
  const dayFirst = col(DAY_COL0);
  const dayLast = col(DAY_COL0 + DAY_COLS - 1);

  const ws: Sheet = {};
  // Толгой
  HEADER.forEach((h, c) => setStr(ws, 0, c, h));
  for (let i = 0; i < DAY_COLS; i++) setNum(ws, 0, DAY_COL0 + i, i + 1);
  codes.forEach((s, i) => setStr(ws, 0, cCode0 + i, s.code));
  setStr(ws, 0, cTotal, 'Total');
  MEAL_COLUMNS.forEach((m, i) => setStr(ws, 0, cMeal0 + i, m.label));

  // Ажилтны мөрүүд
  rows.forEach((row, i) => {
    const r = i + 1;
    const xr = r + 1; // Excel мөрийн дугаар
    setRoom(ws, r, 0, row.room_no ?? row.raw_room ?? null);
    setStr(ws, r, 1, row.shift_code);
    setStr(ws, r, 2, row.emp_code ?? row.raw_id ?? null); // ID үргэлж текст (02103)
    setStr(ws, r, 3, row.surname);
    setStr(ws, r, 4, row.name);
    setStr(ws, r, 5, row.job_position);
    dates.forEach((d, k) => setStr(ws, r, DAY_COL0 + k, row.days[d]));

    const counts = new Map<string, number>();
    for (const d of dates) {
      const c = row.days[d];
      if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    codes.forEach((s, k) => {
      const cc = col(cCode0 + k);
      setNum(ws, r, cCode0 + k, counts.get(s.code) ?? 0, `COUNTIF($${dayFirst}${xr}:$${dayLast}${xr},${cc}$1)`, COUNT_FMT);
    });
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    setNum(ws, r, cTotal, total, `SUM(${col(cCode0)}${xr}:${col(cTotal - 1)}${xr})`, COUNT_FMT);
    const api: Record<(typeof MEAL_COLUMNS)[number]['key'], number> = {
      bed_night: row.bed_nights,
      breakfast: row.breakfast,
      lunch: row.lunch,
      dinner: row.dinner,
    };
    MEAL_COLUMNS.forEach((m, k) => {
      const refs = codes.flatMap((s, j) => (s[m.key] ? [`${col(cCode0 + j)}${xr}`] : []));
      setNum(ws, r, cMeal0 + k, api[m.key], plus(refs), COUNT_FMT);
    });
  });

  // Баганын нийт (кодын тоо, Total, ор хоног, хоол)
  const lastData = rows.length; // 0-based сүүлийн мөр
  const rTot = lastData + 1;
  for (let c = cCode0; c <= lastCol; c++) {
    let v = 0;
    for (let r = 1; r <= lastData; r++) v += Number(ws[`${col(c)}${r + 1}`]?.v ?? 0);
    setNum(ws, rTot, c, v, rows.length ? `SUM(${col(c)}2:${col(c)}${lastData + 1})` : undefined, COUNT_FMT);
  }

  // Өдөр бүрийн кодын тоо (эх файлын 622–628 мөр шиг; Excel-ийн доод мөрийн өдрийн нийт)
  const rDaily0 = rTot + 1;
  codes.forEach((s, k) => {
    const r = rDaily0 + k;
    setStr(ws, r, 5, s.code);
    let sum = 0;
    for (let i = 0; i < DAY_COLS; i++) {
      const d = dates[i];
      const v = d ? rows.reduce((a, row) => a + (row.days[d] === s.code ? 1 : 0), 0) : 0;
      sum += v;
      const cc = col(DAY_COL0 + i);
      setNum(ws, r, DAY_COL0 + i, v, rows.length ? `COUNTIF(${cc}$2:${cc}$${lastData + 1},$F${r + 1})` : undefined);
    }
    setNum(ws, r, cCode0, sum, `SUM(${dayFirst}${r + 1}:${dayLast}${r + 1})`, COUNT_FMT);
  });
  const rDailyTot = rDaily0 + codes.length;
  setStr(ws, rDailyTot, 5, 'TOTAL');
  for (let i = 0; i <= DAY_COLS; i++) {
    const c = i < DAY_COLS ? DAY_COL0 + i : cCode0;
    let v = 0;
    for (let k = 0; k < codes.length; k++) v += Number(ws[`${col(c)}${rDaily0 + k + 1}`]?.v ?? 0);
    const f = codes.length ? `SUM(${col(c)}${rDaily0 + 1}:${col(c)}${rDailyTot})` : undefined;
    setNum(ws, rDailyTot, c, v, f, i < DAY_COLS ? undefined : COUNT_FMT);
  }

  const widths = [...WIDTHS_A_F, ...Array(DAY_COLS).fill(4), ...Array(codes.length + 1).fill(6), ...MEAL_COLUMNS.map(() => 8)];
  return finish(ws, rDailyTot, lastCol, widths);
}
