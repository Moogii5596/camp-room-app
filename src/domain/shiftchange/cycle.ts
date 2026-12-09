// Ээлжийн мөчлөгийн огноо (PRD §3) — ээлж солилцооны дүрэмд хэрэгтэй хэсэг л.
// Ирэх = anchor + k·cycle; явах (D1) = ирэх + onsite_days + 1. Тохиргоо = shift_schedule (кодод хатуу огноо ✖).
// TODO(A00): A03-1 (`src/domain/schedule`)-ийн ижил функцтэй нэгтгэх.
import type { IsoDate } from '../types/api';
import type { ShiftScheduleRow } from '../types/db';
import { dayToIso, isoToDay } from './normalize';

export type CycleSchedule = Pick<ShiftScheduleRow, 'shift_code' | 'anchor_in_date' | 'cycle_days' | 'onsite_days'>;

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** `d`-ээс хойшхи (d орохгүй) хамгийн ойрын, `offset`-оор шилжсэн мөчлөгийн өдөр. */
function nextCycleDay(s: CycleSchedule, d: IsoDate, offset: number): IsoDate {
  const base = isoToDay(s.anchor_in_date) + offset;
  const day = isoToDay(d);
  const k = Math.floor((day - base) / s.cycle_days) + 1;
  return dayToIso(base + k * s.cycle_days);
}

/** Ээлжийн `d`-ээс хойшхи явах өдөр (D1). */
export function nextDeparture(s: CycleSchedule, d: IsoDate): IsoDate {
  return nextCycleDay(s, d, s.onsite_days + 1);
}

/** Ээлжийн `d`-ээс хойшхи ирэх өдөр (R1). */
export function nextArrival(s: CycleSchedule, d: IsoDate): IsoDate {
  return nextCycleDay(s, d, 0);
}

/** `d` өдөр хуваариараа ирж буй ээлж (жнь 11/11 → C). */
export function arrivingShiftOn(schedules: readonly CycleSchedule[], d: IsoDate): CycleSchedule | null {
  const day = isoToDay(d);
  return schedules.find((s) => mod(day - isoToDay(s.anchor_in_date), s.cycle_days) === 0) ?? null;
}

/** Дараагийн ээлж солих (ирэх) өдөр — аль ч ээлжийн, `d`-ээс хойш (жнь 11/12 → Лхагва 11/18). */
export function nextShiftChangeDay(schedules: readonly CycleSchedule[], d: IsoDate): IsoDate | null {
  if (!schedules.length) return null;
  return schedules.map((s) => nextArrival(s, d)).sort()[0];
}

/** Дараагийн явах өдөр — аль ч ээлжийн, `d`-ээс хойш (жнь 11/18 → Пүрэв 11/19). */
export function nextAnyDeparture(schedules: readonly CycleSchedule[], d: IsoDate): IsoDate | null {
  if (!schedules.length) return null;
  return schedules.map((s) => nextDeparture(s, d)).sort()[0];
}
