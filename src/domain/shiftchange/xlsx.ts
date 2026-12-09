// SheetJS адаптер: ArrayBuffer → ParsedShiftChangeRow[]. Браузер (импортын урьдчилсан харагдац) ба Worker-т ижил.
import * as XLSX from 'xlsx';
import { parseShiftChangeWorkbook, type SheetLike, type ShiftChangeParseResult } from './parse';

/** Хуудсыг (бодит утга, харагдах текст) хоёр массив болгоно. */
export function sheetMatrix(sheet: SheetLike): { values: unknown[][]; texts: (string | null)[][] } {
  const ws = sheet as XLSX.WorkSheet;
  const ref = ws['!ref'];
  if (!ref) return { values: [], texts: [] };
  // !ref нь хэт өргөн байж болно (ирцийн файл A1:XDD670) → зөвхөн байгаа нүдээр
  const values: unknown[][] = [];
  const texts: (string | null)[][] = [];
  const origin = XLSX.utils.decode_range(ref).s;
  for (const addr of Object.keys(ws)) {
    if (addr[0] === '!') continue;
    const cell = ws[addr] as XLSX.CellObject;
    if (cell.v === undefined || cell.v === null || cell.v === '') continue;
    const { r, c } = XLSX.utils.decode_cell(addr);
    const ri = r - origin.r;
    const ci = c - origin.c;
    (values[ri] ??= [])[ci] = cell.v;
    (texts[ri] ??= [])[ci] = cell.w ?? String(cell.v);
  }
  for (let i = 0; i < values.length; i++) {
    values[i] ??= [];
    texts[i] ??= [];
  }
  return { values, texts };
}

/** Файлын агуулга (ArrayBuffer / Uint8Array) → уншсан мөрүүд. */
export function readShiftChangeFile(data: ArrayBuffer | Uint8Array): ShiftChangeParseResult & { sheet?: string } {
  const wb = XLSX.read(data, { type: 'array', cellDates: false });
  return parseShiftChangeWorkbook(wb, sheetMatrix);
}
