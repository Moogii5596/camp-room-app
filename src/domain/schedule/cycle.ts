// Ээлжийн 28 хоногийн мөчлөг (PRD §3): ирсэн өдөр R1, дараагийн onsite_days өдөр R,
// дараагийн өдөр өглөө D1. Тохиргоо (anchor, cycle, onsite) нь DB-ийн shift_schedule-аас — кодод хатуу бичихгүй.
import type { IsoDate, ShiftScheduleRow } from '../types/db';
import { addDays, diffDays, eachDay, mod } from './dates';

export type ShiftSchedule = Pick<ShiftScheduleRow, 'shift_code' | 'anchor_in_date' | 'cycle_days' | 'onsite_days'>;

/** Хуваарийн төсөөлсөн код (ирэх R1, кемпт R, явах D1, эс бол null) */
export type ProjectedCode = 'R1' | 'R' | 'D1';

export interface Rotation {
  shift_code: string;
  /** ирэх өдөр (R1) */
  in_date: IsoDate;
  /** явах өдөр (D1) = in_date + onsite_days + 1 */
  out_date: IsoDate;
}

/** Тохиргооны алдааг монголоор буцаана; зөв бол хоосон массив. */
export function validateSchedule(s: ShiftSchedule): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(s.cycle_days) || s.cycle_days < 2) errors.push('Мөчлөг 2-оос багагүй бүхэл тоо байна');
  if (!Number.isInteger(s.onsite_days) || s.onsite_days < 0) errors.push('Ажиллах хоног 0-ээс багагүй бүхэл тоо байна');
  else if (Number.isInteger(s.cycle_days) && s.onsite_days + 2 > s.cycle_days)
    errors.push('Ажиллах хоног + ирэх, явах өдөр мөчлөгөөс хэтэрсэн');
  try {
    diffDays(s.anchor_in_date, s.anchor_in_date);
  } catch {
    errors.push('Ирэх огноо буруу');
  }
  return errors;
}

/** Явах өдрийн мөчлөг доторх байрлал */
function outPhase(s: ShiftSchedule): number {
  return s.onsite_days + 1;
}

/** anchor-аас хойш мөчлөг доторх байрлал (0 = ирэх өдөр) */
export function cyclePhase(s: ShiftSchedule, date: IsoDate): number {
  return mod(diffDays(s.anchor_in_date, date), s.cycle_days);
}

export function projectedCode(s: ShiftSchedule, date: IsoDate): ProjectedCode | null {
  const p = cyclePhase(s, date);
  if (p === 0) return 'R1';
  if (p <= s.onsite_days) return 'R';
  if (p === outPhase(s)) return 'D1';
  return null;
}

/** date-ийг агуулсан ээлж (ирэхээс явах хүртэл, хоёулаа орно); амралтын өдөр бол null */
export function rotationAt(s: ShiftSchedule, date: IsoDate): Rotation | null {
  const p = cyclePhase(s, date);
  if (p > outPhase(s)) return null;
  const in_date = addDays(date, -p);
  return { shift_code: s.shift_code, in_date, out_date: addDays(in_date, outPhase(s)) };
}

/** after-аас хойших (inclusive бол тэр өдрийг оруулна) хамгийн ойрын ирэх өдөр */
export function nextArrival(s: ShiftSchedule, after: IsoDate, inclusive = false): IsoDate {
  const p = cyclePhase(s, after);
  if (p === 0 && inclusive) return after;
  return addDays(after, s.cycle_days - p);
}

/** after-аас хойших (inclusive бол тэр өдрийг оруулна) хамгийн ойрын явах өдөр */
export function nextDeparture(s: ShiftSchedule, after: IsoDate, inclusive = false): IsoDate {
  const p = cyclePhase(s, after);
  const o = outPhase(s);
  if (p === o && inclusive) return after;
  const delta = p < o ? o - p : s.cycle_days - p + o;
  return addDays(after, delta);
}

/**
 * Ажилтан arrival өдөр (хуваарийн дагуу эсвэл ээлжийн бусаар) ирэхэд өөрийн ээлжтэйгээ явах өдөр (PRD §3 дүрэм 2).
 * Жнь B (11/25 anchor): 12/02-нд ирвэл 12/10.
 */
export function departureForArrival(s: ShiftSchedule, arrival: IsoDate): IsoDate {
  return nextDeparture(s, arrival);
}

export function shiftsArrivingOn(schedules: readonly ShiftSchedule[], date: IsoDate): string[] {
  return schedules.filter((s) => cyclePhase(s, date) === 0).map((s) => s.shift_code);
}

export function shiftsDepartingOn(schedules: readonly ShiftSchedule[], date: IsoDate): string[] {
  return schedules.filter((s) => cyclePhase(s, date) === outPhase(s)).map((s) => s.shift_code);
}

/** Аль нэг ээлж кемпт байгаа (R1/R) эсэх — хос ээлжийн дүүргэлтэд */
export function shiftsOnsite(schedules: readonly ShiftSchedule[], date: IsoDate): string[] {
  return schedules
    .filter((s) => {
      const c = projectedCode(s, date);
      return c === 'R1' || c === 'R';
    })
    .map((s) => s.shift_code);
}

/**
 * after-аас хойших хамгийн ойрын ээлж солих (аль нэг ээлж ирэх) өдөр — overtime-ийн сунгалтын хязгаар
 * (PRD §2.9: «дараагийн ээлж солих өдөр (Лхагва) хүртэл»). Хуваарьгүй бол null.
 */
export function nextChangeDay(schedules: readonly ShiftSchedule[], after: IsoDate): IsoDate | null {
  let best: IsoDate | null = null;
  for (const s of schedules) {
    const d = nextArrival(s, after);
    if (best === null || d < best) best = d;
  }
  return best;
}

/** from..to хооронд хуваарийн төсөөлсөн код (хоосон өдөр орохгүй) */
export function projectRange(s: ShiftSchedule, from: IsoDate, to: IsoDate): Array<{ date: IsoDate; code: ProjectedCode }> {
  const out: Array<{ date: IsoDate; code: ProjectedCode }> = [];
  for (const date of eachDay(from, to)) {
    const code = projectedCode(s, date);
    if (code) out.push({ date, code });
  }
  return out;
}

/** from..to хоорондох бүх ээлж (ирэх өдрөөр) */
export function rotationsBetween(s: ShiftSchedule, from: IsoDate, to: IsoDate): Rotation[] {
  const out: Rotation[] = [];
  const first = rotationAt(s, from);
  let in_date = first ? first.in_date : nextArrival(s, from, true);
  while (in_date <= to) {
    out.push({ shift_code: s.shift_code, in_date, out_date: addDays(in_date, outPhase(s)) });
    in_date = addDays(in_date, s.cycle_days);
  }
  return out;
}
