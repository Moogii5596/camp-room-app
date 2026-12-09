// Дутуу утгын төлөв (PRD §2.4) — алдаа биш, бүлгээр харуулж, хайлтаар шүүнэ.
import type { ParsedAttendanceRow } from '../types/api';

export type MissingState =
  | 'no_room' // өрөө хоосон
  | 'room_unrecognized' // өрөө танигдаагүй (рбарам) — утга raw_room-д
  | 'no_shift' // ээлжгүй
  | 'no_id' // ID хоосон
  | 'id_marker' // ID-ийн оронд бүлгийн тэмдэг (NEW10.28, ШИНЭ, Харуул) — raw_id-д
  | 'no_position' // албан тушаалгүй
  | 'absent_month'; // тухайн сард кемпт байгаагүй (өдрийн код бүгд хоосон)

export const MISSING_LABEL: Record<MissingState, string> = {
  no_room: 'Өрөөгүй',
  room_unrecognized: 'Өрөө танигдаагүй',
  no_shift: 'Ээлжгүй',
  no_id: 'ID-гүй',
  id_marker: 'ID-гүй (бүлгийн тэмдэг)',
  no_position: 'Албан тушаалгүй',
  absent_month: 'Энэ сард кемпт байгаагүй',
};

type RowLike = Pick<ParsedAttendanceRow, 'room_no' | 'raw_room' | 'shift_code' | 'emp_code' | 'raw_id' | 'job_position'> & {
  days?: Record<string, string>;
};

export function missingStates(row: RowLike): MissingState[] {
  const out: MissingState[] = [];
  if (row.room_no == null) out.push(row.raw_room != null ? 'room_unrecognized' : 'no_room');
  if (row.shift_code == null) out.push('no_shift');
  if (row.emp_code == null) out.push(row.raw_id != null ? 'id_marker' : 'no_id');
  if (row.job_position == null) out.push('no_position');
  if (row.days && Object.keys(row.days).length === 0) out.push('absent_month');
  return out;
}

/** Төлөв бүрийн мөрийн тоо (урьдчилсан харагдацын хураангуй). */
export function summarizeMissing(rows: RowLike[]): Record<MissingState, number> {
  const out = Object.fromEntries(Object.keys(MISSING_LABEL).map((k) => [k, 0])) as Record<MissingState, number>;
  for (const row of rows) for (const s of missingStates(row)) out[s]++;
  return out;
}
