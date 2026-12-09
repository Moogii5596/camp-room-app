// Хуваарьтай зөрсөн өдрүүд (PRD §8: «Гараар бүртгэгдсэн хуваарьтай зөрвөл алдаатай бүртгэлд харуулж засуулах»).
import type { IsoDate } from '../types/db';
import { eachDay } from './dates';
import { projectedCode, type ShiftSchedule } from './cycle';

export interface ScheduleMismatch {
  date: IsoDate;
  /** stays дахь код (null = мөр байхгүй) */
  actual: string | null;
  /** хуваарийн төсөөлөл (null = амралт) */
  expected: string | null;
}

/**
 * from..to хооронд ажилтны кодыг өөрийн ээлжийн хуваарьтай харьцуулна.
 * R2/R3 нь ирэх өдрийн R1-тэй, D2/D3 нь явах өдрийн D1-тэй тэнцүүд тооцогдоно (хоолны цаг л өөр).
 */
export function scheduleMismatches(
  codes: ReadonlyMap<IsoDate, string> | Readonly<Record<IsoDate, string>>,
  schedule: ShiftSchedule,
  from: IsoDate,
  to: IsoDate,
): ScheduleMismatch[] {
  const get = (d: IsoDate): string | null =>
    (codes instanceof Map ? codes.get(d) : (codes as Record<IsoDate, string>)[d]) ?? null;
  const norm = (c: string | null) => (c === 'R2' || c === 'R3' ? 'R1' : c === 'D2' || c === 'D3' ? 'D1' : c);
  const out: ScheduleMismatch[] = [];
  for (const date of eachDay(from, to)) {
    const actual = get(date);
    const expected = projectedCode(schedule, date);
    if (norm(actual) !== expected) out.push({ date, actual, expected });
  }
  return out;
}
