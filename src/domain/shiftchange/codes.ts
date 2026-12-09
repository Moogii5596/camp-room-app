// Ээлж солилцоо ба ажилтны ээлжийн код (PRD §2.9, хэрэглэгч 2026-12-09): импорт БАЙГАА ажилтны shift_code-ыг
// автоматаар солихгүй — зөрүүг жагсааж (ShiftCodeChange), хэрэглэгч мөр бүрээр «солих / хэвээр» сонгоно.
// Цэвэр функц: planShiftChange (dry-run/commit) болон браузер ашиглана.
import type { IsoDate, ShiftCodeChange } from '../types/api';

export interface ShiftCodeSourceRow {
  src_row: number;
  date: IsoDate;
  shift_code: string | null;
}

/**
 * Файлын мөрүүдээс ажилтны «шинэ» ээлжийн код: хамгийн сүүлийн date-тэй (тэнцвэл хамгийн их src_row) мөрийн
 * хоосон биш, танигдсан код. `src_rows` = танигдсан код бүхий мөрүүд (өсөхөөр). Ийм мөр байхгүй бол null.
 */
export function pickFileShiftCode(
  rows: readonly ShiftCodeSourceRow[],
  isKnown: (code: string) => boolean,
): { value: string; src_rows: number[] } | null {
  const usable = rows.filter((r) => r.shift_code && isKnown(r.shift_code));
  if (!usable.length) return null;
  const latest = usable.reduce((a, b) => (b.date > a.date || (b.date === a.date && b.src_row > a.src_row) ? b : a));
  return { value: latest.shift_code!, src_rows: usable.map((r) => r.src_row).sort((a, b) => a - b) };
}

/** Байгаа ажилтны DB-ийн код файлынхаас өөр бол ShiftCodeChange (old = null ч орно), тэнцүү бол null. */
export function shiftCodeChangeFor(
  emp: { id: number; shift_code: string | null },
  label: string,
  rows: readonly ShiftCodeSourceRow[],
  isKnown: (code: string) => boolean,
): ShiftCodeChange | null {
  const picked = pickFileShiftCode(rows, isKnown);
  if (!picked || picked.value === emp.shift_code) return null;
  return { employee_id: emp.id, label, src_rows: picked.src_rows, old: emp.shift_code, new: picked.value };
}

export interface ShiftCodeChoice {
  employee_id: number;
  apply: boolean;
}

/**
 * Хэрэглэгчийн сонголтыг шалгаж, солих (apply: true) entry-үүдийг буцаана. shift_code_changes-д байхгүй эсвэл
 * давхардсан employee_id → `error` (Worker 400 validation). Сонголтгүй ажилтан = хэвээр.
 */
export function resolveShiftCodeChoices(
  changes: readonly ShiftCodeChange[],
  choices: readonly ShiftCodeChoice[],
): { apply: ShiftCodeChange[]; error: string | null } {
  const byEmp = new Map(changes.map((c) => [c.employee_id, c]));
  const seen = new Set<number>();
  const apply: ShiftCodeChange[] = [];
  for (const ch of choices) {
    if (seen.has(ch.employee_id)) return { apply: [], error: `shift_code_choices: ажилтан #${ch.employee_id} давхардсан.` };
    seen.add(ch.employee_id);
    const c = byEmp.get(ch.employee_id);
    if (!c) return { apply: [], error: `shift_code_choices: ажилтан #${ch.employee_id} ээлжийн кодын зөрүүгийн жагсаалтад алга.` };
    if (ch.apply) apply.push(c);
  }
  return { apply, error: null };
}
