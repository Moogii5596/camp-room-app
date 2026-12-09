// Ээлж солилцооны мөрийг ажилтантай тааруулах (PRD §2.8) — `src/domain/import`-ийн buildEmployeeIndex/matchEmployee
// дээрх нимгэн бүрхүүл: идэвхтэйг түрүүлж, файл доторх «нэг ID өөр нэр», шинэ ажилтны түлхүүр.
import { buildEmployeeIndex, empCodeKey, matchEmployee, nameKey } from '../import';
import type { ParsedShiftChangeRow } from '../types/api';
import type { EmployeeRow } from '../types/db';
import { looseNameKey } from './normalize';

export type MatchConflictKind = 'duplicate_id' | 'ambiguous_name';

export interface MatchConflict {
  src_row: number;
  kind: MatchConflictKind;
  message: string;
  employee_id?: number;
  related_rows?: number[];
  /** Сонгох боломжтой ажилтнууд (хэрэглэгч `choose_employee`-ээр сонгоно) */
  candidates?: Array<{ employee_id: number; label: string }>;
}

export interface RowMatch {
  src_row: number;
  /** null = шинэ ажилтан (эсвэл тодорхойгүй — conflict-ийг үз) */
  employee_id: number | null;
  /** Нэг файлд нэг шинэ хүн олон мөрөнд байвал ижил түлхүүр */
  new_key: string | null;
  /** ambiguous = зөрчлийг шийдтэл юу ч бичихгүй */
  by: 'id' | 'name' | 'new' | 'ambiguous';
}

export interface MatchResult {
  matches: RowMatch[];
  conflicts: MatchConflict[];
}

export type MatchEmployee = Pick<EmployeeRow, 'id' | 'emp_code' | 'surname' | 'name' | 'active'>;

const label = (e: { surname: string | null; name: string }) => `${e.surname ?? ''} ${e.name}`.trim();

export function matchShiftChangeRows(
  rows: readonly ParsedShiftChangeRow[],
  employees: readonly MatchEmployee[],
): MatchResult {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const active = employees.filter((e) => e.active);
  const idxActive = buildEmployeeIndex(active);
  const idxAll = active.length === employees.length ? idxActive : buildEmployeeIndex([...employees]);
  const candidates = (ids: number[]) => ids.map((id) => ({ employee_id: id, label: label(byId.get(id)!) }));

  const matches: RowMatch[] = [];
  const conflicts: MatchConflict[] = [];

  // Файл дотор: нэг ID хоёр өөр нэртэй → зөрчил (§2.8.5)
  const fileNames = new Map<string, Map<string, number[]>>();
  for (const r of rows) {
    const k = empCodeKey(r.emp_code);
    if (!k) continue;
    const m = fileNames.get(k) ?? new Map<string, number[]>();
    const n = looseNameKey(r.surname, r.name) ?? '';
    m.set(n, [...(m.get(n) ?? []), r.src_row]);
    fileNames.set(k, m);
  }
  const fileDup = new Set<string>();
  for (const [k, m] of fileNames) {
    if (m.size < 2) continue;
    fileDup.add(k);
    const all = [...m.values()].flat();
    for (const src_row of all) {
      conflicts.push({
        src_row,
        kind: 'duplicate_id',
        message: `ID ${k} файлд өөр нэртэй ${m.size} хүнд бичигдсэн.`,
        related_rows: all.filter((x) => x !== src_row),
      });
    }
  }

  for (const r of rows) {
    const code = empCodeKey(r.emp_code);
    let m = matchEmployee(r, idxActive);
    if (m.kind === 'new' && idxAll !== idxActive) m = matchEmployee(r, idxAll);

    if (m.kind === 'id') {
      const e = byId.get(m.employee_id)!;
      // «Сансархишиг 940» = «Сансархишиг»: цифр/тэмдэгтийн зөрүүг өөр нэр гэж үзэхгүй
      if (m.name_differs && looseNameKey(e.surname, e.name) !== looseNameKey(r.surname, r.name) && !fileDup.has(code!)) {
        conflicts.push({
          src_row: r.src_row,
          kind: 'duplicate_id',
          message: `ID ${r.raw_id ?? r.emp_code}: файлд «${label(r)}», бүртгэлд «${label(e)}».`,
          employee_id: e.id,
        });
      }
      matches.push({ src_row: r.src_row, employee_id: e.id, new_key: null, by: 'id' });
    } else if (m.kind === 'name') {
      matches.push({ src_row: r.src_row, employee_id: m.employee_id, new_key: null, by: 'name' });
    } else if (m.kind === 'ambiguous') {
      const byCode = code != null && (idxAll.byCode.get(code)?.length ?? 0) > 1;
      conflicts.push({
        src_row: r.src_row,
        kind: byCode ? 'duplicate_id' : 'ambiguous_name',
        message: byCode
          ? `ID ${r.raw_id ?? r.emp_code} бүртгэлд ${m.candidates.length} ажилтанд байна — сонгоно уу.`
          : `«${label(r)}» нэртэй ${m.candidates.length} ажилтан байна — сонгоно уу.`,
        candidates: candidates(m.candidates),
      });
      matches.push({ src_row: r.src_row, employee_id: null, new_key: null, by: 'ambiguous' });
    } else {
      const new_key = code != null ? `id:${code}` : `name:${nameKey(r.surname, r.name) ?? `row${r.src_row}`}`;
      matches.push({ src_row: r.src_row, employee_id: null, new_key, by: 'new' });
    }
  }
  return { matches, conflicts };
}
