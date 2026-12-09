// Ээлж солилцооны мөрийг ажилтантай тааруулах (PRD §2.8): эхний тэггүй ID → эс бөгөөс овог+нэр.
import type { ParsedShiftChangeRow } from '../types/api';
import type { EmployeeRow } from '../types/db';
import { empCodeKey, nameKey } from './normalize';

export type MatchConflictKind = 'duplicate_id' | 'ambiguous_name';

export interface MatchConflict {
  src_row: number;
  kind: MatchConflictKind;
  message: string;
  employee_id?: number;
  related_rows?: number[];
  /** ambiguous_name: сонгох боломжтой ажилтнууд */
  candidates?: number[];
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
  const byCode = new Map<string, MatchEmployee[]>();
  const byName = new Map<string, MatchEmployee[]>();
  for (const e of employees) {
    const k = empCodeKey(e.emp_code);
    if (k) byCode.set(k, [...(byCode.get(k) ?? []), e]);
    const n = nameKey(e.surname, e.name);
    byName.set(n, [...(byName.get(n) ?? []), e]);
  }
  // Идэвхтэйг нь түрүүлж сонгоно
  const pick = (list: MatchEmployee[]) => {
    const act = list.filter((e) => e.active);
    return act.length ? act : list;
  };

  const matches: RowMatch[] = [];
  const conflicts: MatchConflict[] = [];

  // Файл дотор: нэг ID хоёр өөр нэртэй → зөрчил (§2.8.5)
  const fileNames = new Map<string, Map<string, number[]>>();
  for (const r of rows) {
    const k = empCodeKey(r.emp_code);
    if (!k) continue;
    const m = fileNames.get(k) ?? new Map<string, number[]>();
    const n = nameKey(r.surname, r.name);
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
    const nk = nameKey(r.surname, r.name);
    if (code) {
      const cands = pick(byCode.get(code) ?? []);
      if (cands.length === 1) {
        const e = cands[0];
        if (nameKey(e.surname, e.name) !== nk && !fileDup.has(code)) {
          conflicts.push({
            src_row: r.src_row,
            kind: 'duplicate_id',
            message: `ID ${r.raw_id ?? code}: файлд «${label(r)}», бүртгэлд «${label(e)}».`,
            employee_id: e.id,
          });
        }
        matches.push({ src_row: r.src_row, employee_id: e.id, new_key: null, by: 'id' });
        continue;
      }
      if (cands.length > 1) {
        const same = cands.filter((e) => nameKey(e.surname, e.name) === nk);
        if (same.length === 1) {
          matches.push({ src_row: r.src_row, employee_id: same[0].id, new_key: null, by: 'id' });
        } else {
          conflicts.push({
            src_row: r.src_row,
            kind: 'duplicate_id',
            message: `ID ${r.raw_id ?? code} бүртгэлд ${cands.length} ажилтанд байна.`,
            candidates: cands.map((e) => e.id),
          });
          matches.push({ src_row: r.src_row, employee_id: null, new_key: null, by: 'ambiguous' });
        }
        continue;
      }
      // ID бүртгэлд алга → ID-гүй ажилтныг нэрээр (жинхэнэ ID орж ирлээ, §2.4)
      const noId = pick(byName.get(nk) ?? []).filter((e) => !empCodeKey(e.emp_code));
      if (noId.length === 1) {
        matches.push({ src_row: r.src_row, employee_id: noId[0].id, new_key: null, by: 'name' });
        continue;
      }
      if (noId.length > 1) {
        conflicts.push({
          src_row: r.src_row,
          kind: 'ambiguous_name',
          message: `«${label(r)}» нэртэй ID-гүй ${noId.length} ажилтан байна — сонгоно уу.`,
          candidates: noId.map((e) => e.id),
        });
        matches.push({ src_row: r.src_row, employee_id: null, new_key: null, by: 'ambiguous' });
        continue;
      }
      matches.push({ src_row: r.src_row, employee_id: null, new_key: `id:${code}`, by: 'new' });
      continue;
    }
    // ID-гүй мөр → овог + нэр (§2.8.4)
    const cands = pick(byName.get(nk) ?? []);
    if (cands.length === 1) {
      matches.push({ src_row: r.src_row, employee_id: cands[0].id, new_key: null, by: 'name' });
    } else if (cands.length > 1) {
      conflicts.push({
        src_row: r.src_row,
        kind: 'ambiguous_name',
        message: `«${label(r)}» нэртэй ${cands.length} ажилтан байна — сонгоно уу.`,
        candidates: cands.map((e) => e.id),
      });
      matches.push({ src_row: r.src_row, employee_id: null, new_key: null, by: 'ambiguous' });
    } else {
      matches.push({ src_row: r.src_row, employee_id: null, new_key: `name:${nk}`, by: 'new' });
    }
  }
  return { matches, conflicts };
}
