// Excel тайлан бичигч (PRD §6.1): «Ирц», «Өөрчлөлт», «Хураангуй» хуудастай .xlsx.
// Оролт = API-ийн тайлангийн JSON (GET /api/reports/*); гаралт = .xlsx байт (браузер Blob болгож татна).
// Цэвэр TS: React / D1 / fetch-ээс хамаарахгүй.
import * as XLSX from 'xlsx';
import type { ChangesReportResponse, IsoDate, IsoMonth, SummaryReportResponse } from '../types/api';
import { attendanceSheetName, buildAttendanceSheet, type AttendanceReportInput } from './attendanceSheet';
import { buildChangesSheet, CHANGES_SHEET_NAME } from './changesSheet';
import type { StayCodeFlags } from './codes';
import { buildSummarySheet, SUMMARY_SHEET_NAME, type SummarySheetOptions } from './summarySheet';

export { attendanceSheetName, buildAttendanceSheet, daysInMonth } from './attendanceSheet';
export type { AttendanceReportInput, AttendanceReportRow } from './attendanceSheet';
export { buildChangesSheet, CHANGES_SHEET_NAME, toUb } from './changesSheet';
export { buildSummarySheet, SUMMARY_SHEET_NAME } from './summarySheet';
export { clipAttendance, monthsInRange } from './period';
export { MEAL_COLUMNS, orderCodes, TEMPLATE_CODE_ORDER } from './codes';
export type { StayCodeFlags } from './codes';

export interface ReportInput {
  /** GET /api/settings → stay_codes (хоол / ор хоногийн туг, баганын жагсаалт) */
  stayCodes: readonly StayCodeFlags[];
  attendance?: AttendanceReportInput;
  /** Хугацаагаар тайланд: сар бүрийн «Ирц» (attendance-ийн оронд эсвэл нэмэлтээр) */
  attendanceMonths?: AttendanceReportInput[];
  changes?: ChangesReportResponse;
  summary?: SummaryReportResponse;
  summaryOptions?: SummarySheetOptions;
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function buildReportWorkbook(input: ReportInput): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  if (input.attendance) {
    XLSX.utils.book_append_sheet(wb, buildAttendanceSheet(input.attendance, input.stayCodes), attendanceSheetName(input.attendance.month));
  }
  for (const a of input.attendanceMonths ?? []) {
    XLSX.utils.book_append_sheet(wb, buildAttendanceSheet(a, input.stayCodes), attendanceSheetName(a.month));
  }
  if (input.changes) XLSX.utils.book_append_sheet(wb, buildChangesSheet(input.changes), CHANGES_SHEET_NAME);
  if (input.summary) {
    XLSX.utils.book_append_sheet(wb, buildSummarySheet(input.summary, input.stayCodes, input.summaryOptions), SUMMARY_SHEET_NAME);
  }
  if (!wb.SheetNames.length) throw new Error('Тайланд хуудас алга');
  return wb;
}

/** .xlsx байт — браузерт `new Blob([bytes], { type: XLSX_MIME })` */
export function writeReportXlsx(input: ReportInput): Uint8Array {
  const out = XLSX.write(buildReportWorkbook(input), { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer;
  return new Uint8Array(out);
}

/** «Өрөө бүртгэл 2026-11.xlsx» эсвэл «Өрөө бүртгэл 2026-11-01_2026-11-15.xlsx» */
export function reportFileName(period: IsoMonth | { from: IsoDate; to: IsoDate }): string {
  const p = typeof period === 'string' ? period : `${period.from}_${period.to}`;
  return `Өрөө бүртгэл ${p}.xlsx`;
}
