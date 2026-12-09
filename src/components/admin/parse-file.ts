/**
 * Импортын файл (браузерт) → `ImportDryRunRequest`. Таних/унших логик = `src/domain/import`, `src/domain/shiftchange`
 * (энд давтахгүй): толгойн мөрөөр ирц / ээлж солилцоо гэж танина, сарыг хуудасны нэрээс (эс бөгөөс хэрэглэгч сонгоно).
 */
import { detectFileKind, parseAttendanceGrid, readWorkbook, type SheetGrid } from '@/domain/import';
import { gridMatrix, parseShiftChangeRows } from '@/domain/shiftchange';
import type { ImportDryRunRequest, IsoMonth, ParsedAttendanceRow, ParsedShiftChangeRow } from '@/domain/types/api';

export interface ParsedFile {
  file_name: string;
  kind: 'attendance' | 'shiftchange';
  sheet_name: string;
  /** Ирц: хуудасны нэрээс танигдсан сар; null → хэрэглэгчээс асууна */
  month: IsoMonth | null;
  attendance_rows: ParsedAttendanceRow[];
  shiftchange_rows: ParsedShiftChangeRow[];
  /** Хоосон мөр (алгассан) — ирцэд */
  skipped: number;
  /** Уншилтын асуудлын тоо (зөрчил нь dry-run-д дахин гарна) */
  issues: number;
  /** Ирцийн сарыг өөрчилж дахин унших (сар танигдаагүй үед) */
  sheet?: SheetGrid;
}

export class ImportFileError extends Error {}

/** Байт → таньж уншина. Танигдахгүй бол ImportFileError (монгол тайлбартай). */
export function parseImportFile(file_name: string, data: ArrayBuffer, month?: IsoMonth | null): ParsedFile {
  let sheets: SheetGrid[];
  try {
    sheets = readWorkbook(data);
  } catch {
    throw new ImportFileError('Файлыг уншиж чадсангүй — .xlsx Excel файл сонгоно уу.');
  }
  const detected = detectFileKind(sheets);
  if (!detected) throw new ImportFileError('Файлын төрлийг танисангүй: ирцийн (Shift, ID, Овог, Нэр, 1–31) эсвэл ээлж солилцооны (ID, note, date) толгой олдсонгүй.');
  if (detected.kind === 'attendance') return parseAttendanceSheet(file_name, detected.sheet, month ?? null);
  const { values, texts } = gridMatrix(detected.sheet.grid);
  try {
    const r = parseShiftChangeRows(values, texts);
    return {
      file_name,
      kind: 'shiftchange',
      sheet_name: detected.sheet.name,
      month: null,
      attendance_rows: [],
      shiftchange_rows: r.rows,
      skipped: 0,
      issues: r.issues.length,
    };
  } catch (e) {
    throw new ImportFileError((e as Error).message || 'Ээлж солилцооны файл танигдсангүй.');
  }
}

/** Ирцийн хуудсыг (сонгосон сараар) уншина. */
export function parseAttendanceSheet(file_name: string, sheet: SheetGrid, month: IsoMonth | null): ParsedFile {
  try {
    const r = parseAttendanceGrid(sheet, { month });
    return {
      file_name,
      kind: 'attendance',
      sheet_name: sheet.name,
      month: r.month,
      attendance_rows: r.rows,
      shiftchange_rows: [],
      skipped: r.skipped.length,
      issues: r.issues.length,
      sheet,
    };
  } catch (e) {
    throw new ImportFileError((e as Error).message || 'Ирцийн файл танигдсангүй.');
  }
}

export function dryRunBody(f: ParsedFile): ImportDryRunRequest {
  return f.kind === 'attendance'
    ? { file_name: f.file_name, file_kind: 'attendance', month: f.month, attendance_rows: f.attendance_rows }
    : { file_name: f.file_name, file_kind: 'shiftchange', month: null, shiftchange_rows: f.shiftchange_rows };
}

/** Ээлж солилцооны файлын ирэх өдөр (R1/R2/R3-ийн хамгийн олон огноо) — жолоочийн тоог энэ өдрөөр. */
export function arrivalDate(rows: ParsedShiftChangeRow[]): string | null {
  const n = new Map<string, number>();
  for (const r of rows) if (/^R[123]$/i.test(r.note.trim()) && r.date) n.set(r.date, (n.get(r.date) ?? 0) + 1);
  let best: string | null = null;
  for (const [d, c] of n) if (best === null || c > (n.get(best) ?? 0)) best = d;
  return best;
}
