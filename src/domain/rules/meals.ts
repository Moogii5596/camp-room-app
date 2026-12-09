// Хоол, ор хоногийн тооцоо (PRD §2.2): кодын туг (stay_codes) нь DB-ийн тохиргооноос оролтоор ирнэ — кодод хатуу бичихгүй.
// Өглөө = R+R3+D1+D2+D3; Өдөр = R+R2+R3+D2+D3; Орой = R+R1+R2+R3+D3; Ор хоног = R+R1+R2+R3 (seed тугаар).
import { eachDay } from '../schedule/dates';
import type { SummaryReportResponse } from '../types/api';
import type { IsoDate, StayCodeRow } from '../types/db';

export type CodeFlags = Pick<StayCodeRow, 'code' | 'breakfast' | 'lunch' | 'dinner' | 'bed_night'>;

export interface MealCounts {
  breakfast: number;
  lunch: number;
  dinner: number;
  bed_night: number;
}

export interface StayTotals extends MealCounts {
  by_code: Record<string, number>;
}

/** Ээлжгүй (shift_code = null) ажилтны түлхүүр — shift_counts-д */
export const NO_SHIFT_KEY = 'Ээлжгүй';

const flagMap = (flags: readonly CodeFlags[]) => new Map(flags.map((f) => [f.code, f]));

/** Кодуудын дүн. Тохиргоонд байхгүй код зөвхөн by_code-д тоологдоно (хоол, ор хоногт орохгүй). */
export function stayTotals(codes: Iterable<string>, flags: readonly CodeFlags[]): StayTotals {
  const byCode = flagMap(flags);
  const out: StayTotals = { breakfast: 0, lunch: 0, dinner: 0, bed_night: 0, by_code: {} };
  for (const code of codes) {
    if (!code) continue;
    out.by_code[code] = (out.by_code[code] ?? 0) + 1;
    const f = byCode.get(code);
    if (!f) continue;
    out.breakfast += f.breakfast;
    out.lunch += f.lunch;
    out.dinner += f.dinner;
    out.bed_night += f.bed_night;
  }
  return out;
}

export interface SummaryStay {
  date: IsoDate;
  code: string;
  shift_code: string | null;
}

/**
 * «Хураангуй» (PRD §6.1-3) ба сарын хоолны тоо (§6.2): from..to өдөр бүр (хоосон өдөр ч орно) —
 * кодын тоо, ээлжийн тоо (тухайн өдөр stays мөртэй хүн, ээлжгүй = «Ээлжгүй»), ор хоног, хоол; нийт дүн.
 */
export function dailySummary(
  stays: readonly SummaryStay[],
  flags: readonly CodeFlags[],
  from: IsoDate,
  to: IsoDate,
): SummaryReportResponse {
  const byDate = new Map<IsoDate, SummaryStay[]>();
  for (const s of stays) {
    if (s.date < from || s.date > to) continue;
    const list = byDate.get(s.date);
    if (list) list.push(s);
    else byDate.set(s.date, [s]);
  }
  const totals = { bed_nights: 0, breakfast: 0, lunch: 0, dinner: 0 };
  const days = eachDay(from, to).map((date) => {
    const list = byDate.get(date) ?? [];
    const t = stayTotals(
      list.map((s) => s.code),
      flags,
    );
    const shift_counts: Record<string, number> = {};
    for (const s of list) {
      if (!s.code) continue;
      const k = s.shift_code || NO_SHIFT_KEY;
      shift_counts[k] = (shift_counts[k] ?? 0) + 1;
    }
    totals.bed_nights += t.bed_night;
    totals.breakfast += t.breakfast;
    totals.lunch += t.lunch;
    totals.dinner += t.dinner;
    return {
      date,
      code_counts: t.by_code,
      shift_counts,
      bed_nights: t.bed_night,
      breakfast: t.breakfast,
      lunch: t.lunch,
      dinner: t.dinner,
    };
  });
  return { from, to, days, totals };
}

/** «Ирц» хуудасны нэг мөрийн дүн (AttendanceReportResponse.rows[i]) */
export function attendanceRowTotals(
  days: Record<IsoDate, string>,
  flags: readonly CodeFlags[],
): { code_counts: Record<string, number>; bed_nights: number; breakfast: number; lunch: number; dinner: number } {
  const t = stayTotals(Object.values(days), flags);
  return { code_counts: t.by_code, bed_nights: t.bed_night, breakfast: t.breakfast, lunch: t.lunch, dinner: t.dinner };
}
