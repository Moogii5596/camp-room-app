// Файлын мөрийг одоо байгаа ажилтантай тааруулах (PRD §2.8): эхний тэггүй ID → овог + нэр.
import type { EmployeeRow } from '../types/db';
import { empCodeKey, nameKey } from './normalize';

type EmployeeLike = Pick<EmployeeRow, 'id' | 'emp_code' | 'surname' | 'name'>;

export type MatchResult =
  /** ID-аар таарсан; name_differs = нэг ID өөр нэртэй → зөрчил (§2.8.5) */
  | { kind: 'id'; employee_id: number; name_differs: boolean }
  /** Овог+нэрээр таарсан ID-гүй ажилтан; assign_code = файлд жинхэнэ ID ирсэн тул солино */
  | { kind: 'name'; employee_id: number; assign_code: boolean }
  /** Хэд хэдэн ажилтан таарсан → хэрэглэгч сонгоно */
  | { kind: 'ambiguous'; candidates: number[] }
  | { kind: 'new' };

export interface EmployeeIndex {
  byCode: Map<string, EmployeeLike[]>;
  byName: Map<string, EmployeeLike[]>;
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
}

export function buildEmployeeIndex(employees: EmployeeLike[]): EmployeeIndex {
  const idx: EmployeeIndex = { byCode: new Map(), byName: new Map() };
  for (const e of employees) {
    const ck = empCodeKey(e.emp_code);
    if (ck != null) push(idx.byCode, ck, e);
    const nk = nameKey(e.surname, e.name);
    if (nk != null) push(idx.byName, nk, e);
  }
  return idx;
}

export function matchEmployee(
  row: { emp_code: string | null; surname: string | null; name: string | null },
  idx: EmployeeIndex,
): MatchResult {
  const nk = nameKey(row.surname, row.name);
  const ck = empCodeKey(row.emp_code);
  if (ck != null) {
    const byCode = idx.byCode.get(ck);
    if (byCode && byCode.length > 0) {
      const same = byCode.filter((e) => nameKey(e.surname, e.name) === nk);
      const pick = same[0] ?? byCode[0];
      if (byCode.length > 1 && same.length !== 1) return { kind: 'ambiguous', candidates: byCode.map((e) => e.id) };
      return { kind: 'id', employee_id: pick.id, name_differs: same.length === 0 };
    }
    // Шинэ ID: өмнө нь ID-гүй (NEW, ШИНЭ) бүртгэгдсэн ижил нэртэйг солино
    const noCode = nk != null ? (idx.byName.get(nk) ?? []).filter((e) => empCodeKey(e.emp_code) == null) : [];
    if (noCode.length === 1) return { kind: 'name', employee_id: noCode[0].id, assign_code: true };
    if (noCode.length > 1) return { kind: 'ambiguous', candidates: noCode.map((e) => e.id) };
    return { kind: 'new' };
  }
  if (nk == null) return { kind: 'new' };
  const byName = idx.byName.get(nk) ?? [];
  if (byName.length === 1) return { kind: 'name', employee_id: byName[0].id, assign_code: false };
  if (byName.length > 1) {
    const noCode = byName.filter((e) => empCodeKey(e.emp_code) == null);
    if (noCode.length === 1) return { kind: 'name', employee_id: noCode[0].id, assign_code: false };
    return { kind: 'ambiguous', candidates: byName.map((e) => e.id) };
  }
  return { kind: 'new' };
}
