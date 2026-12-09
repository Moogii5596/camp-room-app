// Ээлж солилцооны файл уншигч (PRD §2.7). Хуудасны нэр хамаагүй — толгойн мөрөөр танина.
// Оролт: хуудасны (бодит утга, харагдах текст) 2 хэмжээст массив — браузер, Worker хоёуланд.
// ID / нэр / ээлж / өрөөний хэвшүүлэлт = `src/domain/import` (нэг газар).
import { cleanText, idCellValue, normalizeEmpCode, normalizeRoom, normalizeShiftCode } from '../import';
import type { ParsedShiftChangeRow } from '../types/api';
import { normalizeNote, normalizePhone, parseDateCell } from './normalize';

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
  id: ['id', 'ид', 'ажилтныid', 'код', 'empid'],
  surname: ['ажилтныовог', 'овог', 'surname', 'lastname'],
  name: ['ажилтнынэр', 'нэр', 'name', 'firstname'],
  job_position: ['албантушаал', 'position', 'jobposition'],
  phone: ['утасныдугаар', 'утас', 'phone', 'утасны№'],
  department: ['хэлтэс', 'department', 'хэлтэс/алба'],
  note: ['note', 'тэмдэглэл', 'төлөв'],
  date: ['date', 'огноо'],
  room: ['room', 'өрөө', 'өрөөний№', 'өрөөнийдугаар', 'өрөө/room'],
};
const LABELS: Record<ShiftChangeColumn, string> = {
  shift: 'Shift', id: 'ID', surname: 'Овог', name: 'Нэр', job_position: 'Албан тушаал', phone: 'Утасны дугаар',
  department: 'Хэлтэс', note: 'note', date: 'date', room: 'Room',
};
/** Танихад заавал байх баганууд */
const REQUIRED: ShiftChangeColumn[] = ['id', 'name', 'note', 'date'];

/** Толгой танигдаагүй (ээлж солилцооны файл биш) — импортыг зогсоож шалтгааныг харуулна (PRD §8). */
export class ShiftChangeFormatError extends Error {}

const headerKey = (v: unknown) => (cleanText(v) ?? '').toLocaleLowerCase('mn').replace(/\s+/g, '');

export type ColumnMap = Partial<Record<ShiftChangeColumn, number>>;

function columnsOf(row: readonly unknown[]): ColumnMap {
  const map: ColumnMap = {};
  row.forEach((cell, i) => {
    const k = headerKey(cell);
    if (!k) return;
    const col = (Object.keys(HEADER_ALIASES) as ShiftChangeColumn[]).find((c) => map[c] === undefined && HEADER_ALIASES[c].includes(k));
    if (col) map[col] = i;
  });
  return map;
}

/** Эхний 20 мөрөөс толгойг хайна. Шаардлагатай багана дутуу бол null. */
export function findShiftChangeHeader(rows: readonly (readonly unknown[])[]): { row: number; columns: ColumnMap } | null {
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const columns = columnsOf(rows[r] ?? []);
    if (REQUIRED.every((k) => columns[k] !== undefined)) return { row: r, columns };
  }
  return null;
}

/** Дутуу шаардлагатай баганын нэрс (танихгүй файлын шалтгааныг харуулахад). */
export function missingShiftChangeColumns(rows: readonly (readonly unknown[])[]): string[] {
  let best: ShiftChangeColumn[] = REQUIRED;
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const columns = columnsOf(rows[r] ?? []);
    const miss = REQUIRED.filter((k) => columns[k] === undefined);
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
  /** Уншсан хуудасны нэр */
  sheet?: string;
  /** Бүх мөр (буруу note/огноотой ч) — planShiftChange зөрчил болгоно */
  rows: ParsedShiftChangeRow[];
  issues: ShiftChangeParseIssue[];
}

/**
 * Нэг хуудсыг уншина. Толгой олдохгүй бол ShiftChangeFormatError.
 * @param values  нүдний бодит утга (raw)
 * @param texts   (заавал биш) нүдний харагдах текст — форматаар угтвартай ID (X17169, 02103)-г бодит хэлбэрээр
 */
export function parseShiftChangeRows(
  values: readonly (readonly unknown[])[],
  texts?: readonly (readonly (string | null | undefined)[])[],
): ShiftChangeParseResult {
  const header = findShiftChangeHeader(values);
  if (!header) {
    throw new ShiftChangeFormatError(
      `Ээлж солилцооны файл танигдсангүй: толгойд ${missingShiftChangeColumns(values).join(', ')} багана алга.`,
    );
  }
  const col = header.columns;
  const at = (r: readonly unknown[], k: ShiftChangeColumn) => (col[k] === undefined ? null : r[col[k]!]);
  const rows: ParsedShiftChangeRow[] = [];
  const issues: ShiftChangeParseIssue[] = [];

  for (let i = header.row + 1; i < values.length; i++) {
    const r = values[i] ?? [];
    const src_row = i + 1;
    const idValue = idCellValue(at(r, 'id'), col.id === undefined ? null : texts?.[i]?.[col.id]);
    const { emp_code, raw_id } = normalizeEmpCode(idValue);
    const surname = cleanText(at(r, 'surname'));
    const name = cleanText(at(r, 'name'));
    // §2.4: овог, нэр, ID бүгд хоосон → хоосон мөр (Д/д-тэй ч алгасна)
    if (!surname && !name && emp_code == null && raw_id == null) continue;

    const rawNote = cleanText(at(r, 'note'));
    const rawDate = at(r, 'date');
    const note = normalizeNote(rawNote);
    const date = parseDateCell(rawDate);
    const who = `${surname ?? ''} ${name ?? ''}`.trim() || raw_id || emp_code || `мөр ${src_row}`;

    if (!name && !surname) issues.push({ src_row, kind: 'missing_name', message: `Мөр ${src_row}: овог, нэр хоосон.` });
    if (!note) {
      issues.push({
        src_row,
        kind: 'unknown_code',
        message: `Мөр ${src_row} (${who}): note «${rawNote ?? ''}» танигдсангүй (R1–R3, D1–D3, OVERTIME).`,
      });
    }
    if (!date) {
      issues.push({ src_row, kind: 'bad_date', message: `Мөр ${src_row} (${who}): огноо «${cleanText(rawDate) ?? ''}» уншигдсангүй.` });
    }
    const room = normalizeRoom(at(r, 'room'));

    rows.push({
      src_row,
      shift_code: normalizeShiftCode(at(r, 'shift')),
      emp_code,
      raw_id,
      surname: surname ?? '',
      name: name ?? '',
      job_position: cleanText(at(r, 'job_position')),
      phone: normalizePhone(at(r, 'phone')),
      department: cleanText(at(r, 'department')),
      note: note ?? rawNote ?? '',
      date: date ?? '',
      // Танигдаагүй өрөөний текстийг ч дамжуулна → planShiftChange «unknown_room» гэж асууна
      room_no: room.room_no ?? room.raw_room,
    });
  }
  return { rows, issues };
}
