// «Хураангуй» хуудас (PRD §6.1): өдөр бүрийн кодын тоо, ээлжийн тоо, ор хоног, хоол + нийт мөр.
import type { SummaryReportResponse } from '../types/api';
import { COUNT_FMT, col, finish, setNum, setStr, type Sheet } from './cells';
import { MEAL_COLUMNS, orderCodes, type StayCodeFlags } from './codes';

export const SUMMARY_SHEET_NAME = 'Хураангуй';

export interface SummarySheetOptions {
  /** Ээлжийн баганын дараалал (shift_codes тохиргооноос); байхгүй кодыг ард нь нэмнэ */
  shiftOrder?: readonly string[];
}

export function buildSummarySheet(
  report: SummaryReportResponse,
  stayCodes: readonly StayCodeFlags[],
  opts: SummarySheetOptions = {},
): Sheet {
  const codes = orderCodes(stayCodes, report.days.flatMap((d) => Object.keys(d.code_counts))).map((s) => s.code);
  const shifts = [...(opts.shiftOrder ?? [])];
  for (const d of report.days) for (const s of Object.keys(d.shift_counts)) if (!shifts.includes(s)) shifts.push(s);

  const cShift0 = 1 + codes.length;
  const cMeal0 = cShift0 + shifts.length;
  const lastCol = cMeal0 + MEAL_COLUMNS.length - 1;

  const ws: Sheet = {};
  setStr(ws, 0, 0, 'Огноо');
  codes.forEach((c, i) => setStr(ws, 0, 1 + i, c));
  shifts.forEach((s, i) => setStr(ws, 0, cShift0 + i, `Ээлж ${s}`));
  MEAL_COLUMNS.forEach((m, i) => setStr(ws, 0, cMeal0 + i, m.label));

  report.days.forEach((d, i) => {
    const r = i + 1;
    setStr(ws, r, 0, d.date);
    codes.forEach((c, k) => setNum(ws, r, 1 + k, d.code_counts[c] ?? 0, undefined, COUNT_FMT));
    shifts.forEach((s, k) => setNum(ws, r, cShift0 + k, d.shift_counts[s] ?? 0, undefined, COUNT_FMT));
    const vals = [d.bed_nights, d.breakfast, d.lunch, d.dinner];
    vals.forEach((v, k) => setNum(ws, r, cMeal0 + k, v, undefined, COUNT_FMT));
  });

  const rTot = report.days.length + 1;
  setStr(ws, rTot, 0, 'Нийт');
  const t = report.totals;
  const totals = [t.bed_nights, t.breakfast, t.lunch, t.dinner];
  for (let c = 1; c <= lastCol; c++) {
    let v: number;
    if (c >= cMeal0) v = totals[c - cMeal0];
    else v = report.days.reduce((a, _d, i) => a + Number(ws[`${col(c)}${i + 2}`]?.v ?? 0), 0);
    const f = report.days.length ? `SUM(${col(c)}2:${col(c)}${rTot})` : undefined;
    setNum(ws, rTot, c, v, f, COUNT_FMT);
  }
  return finish(ws, rTot, lastCol, [11, ...Array(lastCol).fill(8)]);
}
