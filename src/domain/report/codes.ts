// Тайлангийн баганын дараалал ба хоол / ор хоногийн туг — stay_codes (тохиргоо)-оос.
import type { StayCodeDto } from '../types/api';

export type StayCodeFlags = Pick<StayCodeDto, 'code' | 'breakfast' | 'lunch' | 'dinner' | 'bed_night'>;

/** Одоогийн Excel загварын баганын дараалал (R3 нэмэгдсэн, PRD §2.2). Зөвхөн харуулах дараалал. */
export const TEMPLATE_CODE_ORDER = ['R', 'R2', 'R1', 'R3', 'D1', 'D2', 'D3'] as const;

export type MealKey = 'bed_night' | 'breakfast' | 'lunch' | 'dinner';
export const MEAL_COLUMNS: ReadonlyArray<{ key: MealKey; label: string }> = [
  { key: 'bed_night', label: 'Ор хоног' },
  { key: 'breakfast', label: 'Өглөөний хоол' },
  { key: 'lunch', label: 'Өдрийн хоол' },
  { key: 'dinner', label: 'Оройн хоол' },
];

/**
 * Тайлангийн кодын жагсаалт: загварын дараалал → бусад stay_codes (тохиргооны дарааллаар) →
 * датанд байгаа ч тохиргоонд байхгүй код (тугагүй, тоологдоно).
 */
export function orderCodes(stayCodes: readonly StayCodeFlags[], seen: Iterable<string> = []): StayCodeFlags[] {
  const byCode = new Map(stayCodes.map((s) => [s.code, s]));
  const out: StayCodeFlags[] = [];
  const add = (code: string) => {
    if (out.some((o) => o.code === code)) return;
    out.push(byCode.get(code) ?? { code, breakfast: 0, lunch: 0, dinner: 0, bed_night: 0 });
  };
  for (const c of TEMPLATE_CODE_ORDER) if (byCode.has(c)) add(c);
  for (const s of stayCodes) add(s.code);
  for (const c of seen) if (c) add(c);
  return out;
}
