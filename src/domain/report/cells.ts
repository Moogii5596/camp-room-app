// SheetJS (xlsx) cell туслахууд — тайлангийн хуудсууд хуваалцана. Цэвэр TS.
import * as XLSX from 'xlsx';

/** «-» гэж тэгийг харуулдаг одоогийн Excel загварын формат */
export const COUNT_FMT = '_(* #,##0_);_(* \\(#,##0\\);_(* "-"??_);_(@_)';

export type Sheet = XLSX.WorkSheet;

export function col(c: number): string {
  return XLSX.utils.encode_col(c);
}

export function addr(r: number, c: number): string {
  return XLSX.utils.encode_cell({ r, c });
}

export function setStr(ws: Sheet, r: number, c: number, v: string | null | undefined): void {
  if (v == null || v === '') return;
  ws[addr(r, c)] = { t: 's', v };
}

export function setNum(ws: Sheet, r: number, c: number, v: number, f?: string, z?: string): void {
  const cell: XLSX.CellObject = { t: 'n', v };
  if (f) cell.f = f;
  if (z) cell.z = z;
  ws[addr(r, c)] = cell;
}

/** Цэвэр цифр бол тоо (одоогийн загвар шиг), бусад үед текст. */
export function setRoom(ws: Sheet, r: number, c: number, v: string | null | undefined): void {
  if (v == null || v === '') return;
  if (/^[1-9]\d*$/.test(v)) setNum(ws, r, c, Number(v));
  else setStr(ws, r, c, v);
}

export function finish(ws: Sheet, lastRow: number, lastCol: number, widths?: number[]): Sheet {
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(lastRow, 0), c: Math.max(lastCol, 0) } });
  if (widths) ws['!cols'] = widths.map((wch) => ({ wch }));
  return ws;
}

/** Формула: эсүүдийн нийлбэр; хоосон бол 0 */
export function plus(refs: string[]): string {
  return refs.length ? refs.join('+') : '0';
}
