// Ээлж солилцооны файл уншигч (PRD §2.7). Хуудасны нэр хамаагүй — толгойн мөрөөр танина.
// Оролт: SheetJS-ийн `sheet_to_json(ws, { header: 1, raw: true, defval: null })` маягийн 2D массив.
// SheetJS-ээс шууд хамаарахгүй → браузер (урьдчилсан харагдац) болон Worker хоёулаа ашиглана.
import type { ParsedShiftChangeRow } from '../types/api';
import {
  cellText,
  normalizeEmpCode,
  normalizeNote,
  normalizePhone,
  normalizeRoom,
  normalizeShiftCode,
  parseDateCell,
} from './normalize';

export type SheetCells = ReadonlyArray<ReadonlyArray<unknown>>;

export type ShiftChangeColumn =
  | 'shift'
  | 'id'
  | 'surname'
  | 'name'
  | 'job_position'
  | 'phone'
  | 'department'
  | 'note'
  | 'date'
  | 'room';

/** Толгойн нэрийн хувилбарууд (жижиг үсгээр, зайгүйгээр харьцуулна). */
const HEADER_ALIASES: Record<ShiftChangeColumn, string[]> = {
  shift: ['shift', 'ээлж', 'shiftcode'],
  id: ['id', 'ажилтныid', 'код', 'дугаар№', 'empid'],
  surname: ['ажилтныовог', 'овог', 'surname', 'lastname'],
  name: ['ажилтнынэр', 'нэр', 'name', 'firstname'],
  job_position: ['албантушаал', 'position', 'jobposition'],
  phone: ['утасныдугаар', 'утас', 'phone', 'утасны№'],
  department: ['хэлтэс', 'department', 'хэлтэс/алба'],
  note: ['note', 'тэмдэглэл', 'төлөв'],
  date: ['date', 'огноо'],
  room: ['room', 'өрөө', 'өрөөний№', 'өрөөнийдугаар'],
};

/** Танихад заавал байх баганууд. */
const REQUIRED: ShiftChangeColumn[] = ['id', 'name', 'note', 'date'];

const headerKey = (v: unknown) => (cellText(v) ?? '').toLocaleLowerCase('mn').replace(/\s+/g, '');

export type ColumnMap = Partial<Record<ShiftChangeColumn, number>>;

/** Мөр нь толгой мөн бол баганы байрлалыг буцаана, үгүй бол null. */
export function matchHeaderRow(row: ReadonlyArray<unknown>): ColumnMap | null {
  const map: ColumnMap = {};
  row.forEach((cell, i) => {
    const k = headerKey(cell);
    if (!k) return;
    for (const col of Object.keys(HEADER_ALIASES) as ShiftChangeColumn[]) {
      if (map[col] === undefined && HEADER_ALIASES[col].includes(k)) {
        map[col] = i;
        return;
      }
    }
  });
  return REQUIRED.every((c) => map[c] !== undefined) ? map : null;
}

/** Эхний 20 мөрөөс толгойг хайна. */
export function findHeader(cells: SheetCells): { index: number; columns: ColumnMap } | null {
  const max = Math.min(cells.length, 20);
  for (let i = 0; i < max; i++) {
    const columns = matchHeaderRow(cells[i] ?? []);
    if (columns) return { index: i, columns };
  }
  return null;
}

export type ShiftChangeIssueKind =
  | 'unknown_note' // note R1..R3 / D1..D3 / OVERTIME биш
  | 'bad_date' // огноо танигдсангүй
  | 'missing_name' // нэр хоосон
  | 'unknown_shift_code'; // тохиргоонд байхгүй ээлжийн код

export interface ShiftChangeIssue {
  /** Excel-ийн мөрийн дугаар (1-ээс) */
  src_row: number;
  kind: ShiftChangeIssueKind;
  message: string;
}

export interface ShiftChangeParseResult {
  /** Толгойн мөрийн Excel дугаар (1-ээс) */
  header_row: number;
  /** Бүрэн уншигдсан мөрүүд (note, date зөв). */
  rows: ParsedShiftChangeRow[];
  /** Засуулах мөрүүд — rows-д ороогүй (note/date буруу) эсвэл анхааруулгатай (код). */
  issues: ShiftChangeIssue[];
}

export class ShiftChangeFormatError extends Error {}

export interface ParseOptions {
  /** Тохиргооны shift_codes (хэвшсэн). Өгвөл танигдаагүй кодыг issue болгоно. */
  knownShiftCodes?: Iterable<string>;
}

/**
 * Нэг хуудсыг уншина. Толгой олдохгүй бол `ShiftChangeFormatError` (импортыг зогсоож шалтгааныг харуулна, PRD §8).
 * Хоосон мөр, «Д/д»-ээс өөр утгагүй мөрийг алгасна.
 */
export function parseShiftChangeSheet(cells: SheetCells, opts: ParseOptions = {}): ShiftChangeParseResult {
  const header = findHeader(cells);
  if (!header) {
    throw new ShiftChangeFormatError(
      'Ээлж солилцооны файлын толгой олдсонгүй: ID, нэр, note, date баганууд шаардлагатай.',
    );
  }
  const { columns: c } = header;
  const known = opts.knownShiftCodes ? new Set([...opts.knownShiftCodes].map((s) => normalizeShiftCode(s))) : null;
  const get = (row: ReadonlyArray<unknown>, col: ShiftChangeColumn) => (c[col] === undefined ? null : row[c[col]!]);

  const rows: ParsedShiftChangeRow[] = [];
  const issues: ShiftChangeIssue[] = [];

  for (let i = header.index + 1; i < cells.length; i++) {
    const row = cells[i] ?? [];
    const src_row = i + 1;
    const meaningful = (Object.keys(c) as ShiftChangeColumn[]).some((col) => cellText(get(row, col)) != null);
    if (!meaningful) continue;

    const rawId = cellText(get(row, 'id'));
    const surname = cellText(get(row, 'surname')) ?? '';
    const name = cellText(get(row, 'name')) ?? '';
    const shift_code = normalizeShiftCode(get(row, 'shift'));
    const noteRaw = cellText(get(row, 'note'));
    const note = normalizeNote(noteRaw);
    const date = parseDateCell(get(row, 'date'));
    const label = `${surname} ${name}`.trim() || rawId || `мөр ${src_row}`;

    let ok = true;
    if (!name && !surname) {
      issues.push({ src_row, kind: 'missing_name', message: `${src_row}-р мөр: овог, нэр хоосон.` });
      ok = false;
    }
    if (!note) {
      issues.push({
        src_row,
        kind: 'unknown_note',
        message: `${label}: note «${noteRaw ?? ''}» танигдсангүй (R1–R3, D1–D3, OVERTIME).`,
      });
      ok = false;
    }
    if (!date) {
      issues.push({
        src_row,
        kind: 'bad_date',
        message: `${label}: огноо «${cellText(get(row, 'date')) ?? ''}» танигдсангүй.`,
      });
      ok = false;
    }
    if (shift_code && known && !known.has(shift_code)) {
      issues.push({
        src_row,
        kind: 'unknown_shift_code',
        message: `${label}: ээлжийн код «${shift_code}» тохиргоонд алга — нэмэх үү?`,
      });
    }
    if (!ok) continue;

    rows.push({
      src_row,
      shift_code,
      emp_code: normalizeEmpCode(get(row, 'id')),
      raw_id: rawId,
      surname,
      name,
      job_position: cellText(get(row, 'job_position')),
      phone: normalizePhone(get(row, 'phone')),
      department: cellText(get(row, 'department')),
      note: note!,
      date: date!,
      room_no: normalizeRoom(get(row, 'room')),
    });
  }

  return { header_row: header.index + 1, rows, issues };
}

/** Хэд хэдэн хуудаснаас толгойгоор нь ээлж солилцооны хуудсыг сонгоно (нэр хамаагүй). */
export function pickShiftChangeSheet(sheets: Record<string, SheetCells>): string | null {
  for (const [name, cells] of Object.entries(sheets)) {
    if (findHeader(cells)) return name;
  }
  return null;
}
