// Файлын байт → ээлж солилцооны мөрүүд. Excel уншилт = `src/domain/import` (readWorkbook) — нэг газар.
import { readWorkbook, type SheetGrid } from '../import';
import { findShiftChangeHeader, parseShiftChangeRows, ShiftChangeFormatError, type ShiftChangeParseResult } from './parse';

/** Торыг (бодит утга, харагдах текст) хоёр массив болгоно. */
export function gridMatrix(grid: SheetGrid['grid']): { values: unknown[][]; texts: (string | null)[][] } {
  return {
    values: grid.map((row) => row.map((c) => c?.v ?? null)),
    texts: grid.map((row) => row.map((c) => c?.w ?? (c?.v != null ? String(c.v) : null))),
  };
}

/** Номын хуудсуудаас ээлж солилцооны толгойтойг олж уншина (хуудасны нэр хамаагүй). Олдохгүй бол ShiftChangeFormatError. */
export function readShiftChangeFile(data: ArrayBuffer | Uint8Array): ShiftChangeParseResult {
  const sheets = readWorkbook(data);
  for (const sheet of sheets) {
    const { values, texts } = gridMatrix(sheet.grid);
    if (findShiftChangeHeader(values)) return { ...parseShiftChangeRows(values, texts), sheet: sheet.name };
  }
  const first = sheets[0];
  if (!first) throw new ShiftChangeFormatError('Ээлж солилцооны файл танигдсангүй: хуудас алга.');
  return parseShiftChangeRows(gridMatrix(first.grid).values); // шалтгаантай ShiftChangeFormatError шиднэ
}
