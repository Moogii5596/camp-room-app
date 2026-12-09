/**
 * Импортын урьдчилсан харагдац дахь хэрэглэгчийн шийдвэр: мөр (src_row) тутамд нэг объект → `ImportResolution[]`.
 * Шинэ төрлийн шийдвэр (жнь ShiftChange-ийн «ээлж солих / хэвээр») = RowDecision-д нэг талбар + toResolutions-д нэг мөр.
 */
import type { ImportConflict, ImportResolution } from '@/domain/types/api';

export type EditPatch = Extract<ImportResolution, { action: 'edit' }>['patch'];

export interface RowDecision {
  /** Мөрийг импортоос хасах */
  skip?: boolean;
  /** Утга засах (duplicate_id, unknown_code г.м.) */
  patch?: EditPatch;
  /** ambiguous_name: сонгосон ажилтан */
  employee_id?: number;
  /** manual_edit_differs: true = файлаар дарах, үгүй бол гараархыг үлдээнэ (анхдагч) */
  overwrite?: boolean;
  /** unknown_room: өрөөг жагсаалтад нэмэх */
  add_room?: boolean;
}

export type Decisions = Record<number, RowDecision>;

export function toResolutions(d: Decisions): ImportResolution[] {
  const out: ImportResolution[] = [];
  for (const [k, r] of Object.entries(d)) {
    const src_row = Number(k);
    if (r.skip) {
      out.push({ src_row, action: 'skip' });
      continue;
    }
    if (r.patch && Object.keys(r.patch).length) out.push({ src_row, action: 'edit', patch: r.patch });
    if (r.employee_id != null) out.push({ src_row, action: 'choose_employee', employee_id: r.employee_id });
    if (r.overwrite) out.push({ src_row, action: 'overwrite' });
    if (r.add_room) out.push({ src_row, action: 'add_room' });
  }
  return out;
}

/** Мөрийн зөрчлүүдийг src_row-оор бүлэглэнэ (дарааллыг хадгална). */
export function groupConflicts(conflicts: ImportConflict[]): Array<{ src_row: number; items: ImportConflict[] }> {
  const map = new Map<number, ImportConflict[]>();
  for (const c of conflicts) map.set(c.src_row, [...(map.get(c.src_row) ?? []), c]);
  return [...map].map(([src_row, items]) => ({ src_row, items }));
}

export const CONFLICT_LABEL: Record<ImportConflict['kind'], string> = {
  unknown_code: 'Танигдаагүй код / утга',
  duplicate_id: 'Давхардсан ID',
  manual_edit_differs: 'Гараар зассан өдөртэй зөрсөн',
  unknown_room: 'Бүртгэлгүй өрөө',
  ambiguous_name: 'Нэрээр хэд хэдэн хүнтэй таарсан',
};

/** «2 хасах, 1 засах, …» — баталгаажуулах цонхонд. */
export function decisionsLabel(d: Decisions): string {
  const n = { skip: 0, edit: 0, choose: 0, overwrite: 0, add_room: 0 };
  for (const r of Object.values(d)) {
    if (r.skip) n.skip++;
    else {
      if (r.patch) n.edit++;
      if (r.employee_id != null) n.choose++;
      if (r.overwrite) n.overwrite++;
      if (r.add_room) n.add_room++;
    }
  }
  return [
    n.skip && `${n.skip} мөр хасах`,
    n.edit && `${n.edit} засах`,
    n.choose && `${n.choose} ажилтан сонгосон`,
    n.overwrite && `${n.overwrite} гараархыг дарах`,
    n.add_room && `${n.add_room} өрөө нэмэх`,
  ]
    .filter(Boolean)
    .join(', ');
}
