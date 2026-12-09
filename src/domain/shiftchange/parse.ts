// Ээлж солилцооны файл уншигч (PRD §2.7). Хуудасны нэр хамаагүй — толгойн мөрөөр танина.
// Оролт: хуудасны 2 хэмжээст массив (SheetJS `sheet_to_json({header:1, raw:true})`) — браузер, Worker хоёуланд.
import type { ParsedShiftChangeRow } from '../types/api';
import {
  cleanText,
  normalizeEmpCode,
  normalizeNote,
  normalizePhone,
  normalizeRoom,
  normalizeShiftCode,
  parseDateCell,
} from './normalize';

export type ShiftChangeColumn =
  | 'seq'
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

const REQUIRED: ShiftChangeColumn[] = ['shift', 'id', 'surname', 'name', 'note', 'date'];

const LABELS: Record<ShiftChangeColumn, string> = {
  seq: 'Д/д',
  shift: 'Shift',
  id: 'ID',
  surname: 'Овог',
  name: 'Нэр',
  job_position: 'Албан тушаал',
  phone: 'Утасны дугаар',
  department: 'Хэлтэс',
  note: 'note',
  date: 'date',
  room: 'Өрөө / Room',
};

function headerKey(v: unknown): ShiftChangeColumn | null {
  const s = cleanText(v)?.toLocaleLowerCase('mn').replace(/\s+/g, ' ');
  if (!s) return null;
  if (s === 'д/д' || s === 'д.д' || s === '№' || s === 'дд') return 'seq';
  if (s === 'shift' || s === 'ээлж') return 'shift';
  if (s === 'id' || s === 'ид' || s === 'ажилтны id' || s === 'код') return 'id';
  if (s.includes('овог')) return 'surname';
  if (s.includes('нэр')) return 'name';
  if (s.includes('албан тушаал')) return 'job_position';
  if (s.includes('утас')) return 'phone';
  if (s.includes('хэлтэс')) return 'department';
  if (s === 'note' || s === 'тэмдэглэл') return 'note';
  if (s === 'date' || s === 'огноо') return 'date';
  if (s === 'room' || s === 'өрөө' || s.startsWith('өрөө')) return 'room';
  return null;
}

export interface ShiftChangeHeader {
  /** 0-д суурилсан мөрийн индекс */
  row: number;
  columns: Partial<Record<ShiftChangeColumn, number>>;
}

/** Эхний 15 мөрөөс ээлж солилцооны толгойг хайна. Шаардлагатай багана дутуу бол null. */
export function findShiftChangeHeader(rows: readonly (readonly unknown[])[]): ShiftChangeHeader | null {
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const columns: Partial<Record<ShiftChangeColumn, number>> = {};
    (rows[r] ?? []).forEach((cell, c) => {
      const k = headerKey(cell);
      if (k && columns[k] === undefined) columns[k] = c;
    });
    if (REQUIRED.every((k) => columns[k] !== undefined)) return { row: r, columns };
  }
  return null;
}

/** Дутуу шаардлагатай баганын нэрс (танихгүй файлын шалтгааныг харуулахад). */
export function missingShiftChangeColumns(rows: readonly (readonly unknown[])[]): string[] {
  let best: ShiftChangeColumn[] = REQUIRED;
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const found = new Set((rows[r] ?? []).map(headerKey));
    const miss = REQUIRED.filter((k) => !found.has(k));
    if (miss.length < best.length) best = miss;
  }
  return best.map((k) => LABELS[k]);
}

export type ParseIssueKind = 'unknown_code' | 'bad_date' | 'missing_name';

export interface ShiftChangeParseIssue {
  /** Excel-ийн мөрийн дугаар (1-ээс) */
  src_row: number;
  kind: ParseIssueKind;
  message: string;
}

export interface ShiftChangeParseResult {
  ok: boolean;
  /** ok=false үед: шалтгаан (монголоор) */
  error?: string;
  rows: ParsedShiftChangeRow[];
  issues: ShiftChangeParseIssue[];
}

/**
 * @param values  нүдний бодит утга (raw)
 * @param texts   (заавал биш) нүдний харагдах текст — `raw_id`-д угтвартай хэлбэрийг (X17169) хадгална
 */
export function parseShiftChangeRows(
  values: readonly (readonly unknown[])[],
  texts?: readonly (readonly (string | null | undefined)[])[],
): ShiftChangeParseResult {
  const header = findShiftChangeHeader(values);
  if (!header) {
    return {
      ok: false,
      error: `Ээлж солилцооны файл танигдсангүй: толгойд ${missingShiftChangeColumns(values).join(', ')} багана алга.`,
      rows: [],
      issues: [],
    };
  }
  const col = header.columns;
  const at = (r: readonly unknown[], k: ShiftChangeColumn) => (col[k] === undefined ? null : r[col[k]!]);
  const rows: ParsedShiftChangeRow[] = [];
  const issues: ShiftChangeParseIssue[] = [];

  for (let i = header.row + 1; i < values.length; i++) {
    const r = values[i] ?? [];
    const src_row = i + 1;
    const rawIdValue = at(r, 'id');
    const surname = cleanText(at(r, 'surname'));
    const name = cleanText(at(r, 'name'));
    const rawNote = cleanText(at(r, 'note'));
    const rawDate = at(r, 'date');
    // §2.4: овог, нэр, ID бүгд хоосон → хоосон мөр (алгасна)
    if (!surname && !name && cleanText(rawIdValue) === null) continue;

    const idText = col.id !== undefined ? cleanText(texts?.[i]?.[col.id]) : null;
    const raw_id = idText ?? cleanText(rawIdValue);
    const note = normalizeNote(rawNote);
    const date = parseDateCell(rawDate);

    if (!name && !surname) {
      issues.push({ src_row, kind: 'missing_name', message: `Мөр ${src_row}: овог, нэр хоосон.` });
    }
    if (!note) {
      issues.push({
        src_row,
        kind: 'unknown_code',
        message: `Мөр ${src_row}: note «${rawNote ?? ''}» танигдсангүй (R1–R3, D1–D3, OVERTIME).`,
      });
    }
    if (!date) {
      issues.push({ src_row, kind: 'bad_date', message: `Мөр ${src_row}: огноо «${cleanText(rawDate) ?? ''}» уншигдсангүй.` });
    }

    rows.push({
      src_row,
      shift_code: normalizeShiftCode(at(r, 'shift')),
      emp_code: normalizeEmpCode(rawIdValue),
      raw_id,
      surname: surname ?? '',
      name: name ?? '',
      job_position: cleanText(at(r, 'job_position')),
      phone: normalizePhone(at(r, 'phone')),
      department: cleanText(at(r, 'department')),
      note: note ?? rawNote ?? '',
      date: date ?? '',
      room_no: normalizeRoom(at(r, 'room')),
    });
  }
  return { ok: true, rows, issues };
}

/** SheetJS-ийн WorkSheet-тэй төстэй хамгийн бага интерфэйс (санг шууд импортлохгүй). */
export interface SheetLike {
  [cell: string]: unknown;
}
export interface WorkbookLike {
  SheetNames: string[];
  Sheets: Record<string, SheetLike>;
}
export interface SheetToMatrix {
  (sheet: SheetLike): { values: unknown[][]; texts: (string | null)[][] };
}

/**
 * Номын бүх хуудаснаас ээлж солилцооны толгойтойг олж уншина (хуудасны нэр хамаагүй).
 * `toMatrix` — SheetJS-ээр хуудсыг (утга, текст) массив болгох функц (`sheetMatrix` xlsx.ts-д).
 */
export function parseShiftChangeWorkbook(
  wb: WorkbookLike,
  toMatrix: SheetToMatrix,
): ShiftChangeParseResult & { sheet?: string } {
  let firstError: string | undefined;
  for (const sheet of wb.SheetNames) {
    const { values, texts } = toMatrix(wb.Sheets[sheet]);
    if (!findShiftChangeHeader(values)) {
      firstError ??= `«${sheet}»: толгойд ${missingShiftChangeColumns(values).join(', ')} багана алга.`;
      continue;
    }
    return { ...parseShiftChangeRows(values, texts), sheet };
  }
  return { ok: false, error: `Ээлж солилцооны файл танигдсангүй. ${firstError ?? 'Хуудас алга.'}`, rows: [], issues: [] };
}
