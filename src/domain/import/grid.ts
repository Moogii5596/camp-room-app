// Excel → хүснэгтэн тор. SheetJS (xlsx) нь цэвэр JS тул браузер, Worker хоёуланд ажиллана.
import * as XLSX from 'xlsx';

/** Нүд: бодит утга (v) ба Excel-ийн харуулсан текст (w, форматаар угтвар/тэг агуулж болно). */
export interface Cell {
  v: string | number | boolean | null;
  w?: string;
}
/** grid[r][c]; r, c 0-ээс. Хоосон нүд = null. */
export type Grid = Array<Array<Cell | null>>;

export interface SheetGrid {
  name: string;
  grid: Grid;
}

/** Хуудас бүрийг тор болгоно. `maxCols` — хэт өргөн `!ref` (жнь A1:XDD670)-ээс хамгаална. */
export function readWorkbook(data: ArrayBuffer | Uint8Array, maxCols = 80): SheetGrid[] {
  const wb = XLSX.read(data, { type: 'array', cellDates: false, cellFormula: false, cellHTML: false });
  return wb.SheetNames.map((name) => ({ name, grid: sheetToGrid(wb.Sheets[name], maxCols) }));
}

export function sheetToGrid(ws: XLSX.WorkSheet, maxCols = 80): Grid {
  const ref = ws['!ref'];
  if (!ref) return [];
  const range = XLSX.utils.decode_range(ref);
  const lastCol = Math.min(range.e.c, range.s.c + maxCols - 1);
  const grid: Grid = [];
  for (let r = 0; r <= range.e.r; r++) {
    const row: Array<Cell | null> = [];
    let any = false;
    for (let c = 0; c <= lastCol; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
      if (!cell || cell.v == null || cell.v === '' || cell.t === 'e') {
        row.push(null);
        continue;
      }
      const v = cell.v instanceof Date ? cell.v.toISOString() : (cell.v as string | number | boolean);
      row.push(cell.w != null ? { v, w: cell.w } : { v });
      any = true;
    }
    grid.push(any ? row : []);
  }
  return grid;
}

export const cellAt = (grid: Grid, r: number, c: number): Cell | null => grid[r]?.[c] ?? null;
