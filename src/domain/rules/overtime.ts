// Overtime (сунгалт) — PRD §2.9, §3: дараагийн ээлж солих (аль нэг ээлж ирэх) өдөр хүртэл (орно) R,
// түүний дараах хамгийн ойрын явах өдөр D1 (автомат, planned=1). shiftchange/plan.ts-ийн OVERTIME салбартай ижил тооцоо.
// R бөглөх/хасах = StayPlanner (src/domain/schedule) — давтахгүй.
import { AUTO, isDepartureCode, StayPlanner, type DayStay, type StayPlan } from '../schedule/autofill';
import { nextChangeDay, nextDeparture, type ShiftSchedule } from '../schedule/cycle';
import { addDays } from '../schedule/dates';
import type { IsoDate, StaySource } from '../types/db';

export interface OvertimeWindow {
  /** R бөглөх сүүлийн өдөр (ээлж солих өдөр, орно) */
  until: IsoDate;
  /** Төлөвлөсөн D1 өдөр */
  leave: IsoDate;
}

/** from-оос хойших сунгалтын хугацаа; хуваарь тохируулаагүй бол null */
export function overtimeWindow(schedules: readonly ShiftSchedule[], from: IsoDate): OvertimeWindow | null {
  const until = nextChangeDay(schedules, from);
  if (!until) return null;
  const leave = schedules.map((s) => nextDeparture(s, until)).sort()[0];
  return { until, leave };
}

export interface OvertimeDecisionInput {
  decision: 'extend' | 'leave';
  /** Шийдвэрийн өдөр: extend бол R эхлэх, leave бол D1 өдөр */
  date: IsoDate;
  /** extend: R бөглөх сүүлийн өдрийг гараар заасан (орно); D1 = маргааш нь */
  until?: IsoDate;
  schedules: readonly ShiftSchedule[];
  source: StaySource;
  /**
   * Өрөө. undefined ЭСВЭЛ null = өмнөх өрөөндөө үлдэнэ (StayPlanner өмнөх өдрийн өрөөг авна) — сунгах/буух
   * шийдвэр өрөөг арчихгүй (shiftchange/plan.ts-ийн `row.room_no ?? undefined`-тэй ижил). Өрөөний дугаар өгвөл тэр өрөөнд.
   */
  room_no?: string | null;
  /** leave: шийдвэрийн өдөр (ubToday). date > today+1 бол today+1..date-1-д R бөглөнө (завсаргүй). */
  today?: IsoDate;
  /** Гараар зассан өдрийг ч дарах */
  force?: boolean;
}

/** Сунгах / буух шийдвэрийн stays төлөвлөгөө (нэг ажилтан). */
export function planOvertimeDecision(stays: readonly DayStay[], input: OvertimeDecisionInput): StayPlan {
  const planner = new StayPlanner(stays);
  const { date, source, force } = input;
  const room_no = input.room_no ?? undefined;
  if (input.decision === 'leave') {
    // D1 нь шийдвэрийн өдрийн маргаашаас хойш бол завсарт R (автомат; гараар зассан өдрийг дарахгүй, төлөвлөсөн D1 → R)
    if (input.today && date > addDays(input.today, 1))
      planner.extend({ from: addDays(input.today, 1), until: addDays(date, -1), source: AUTO, room_no, force });
    planner.depart({ date, code: 'D1', source, room_no, force });
    return planner.result();
  }
  const win = input.until ? null : overtimeWindow(input.schedules, date);
  const until = input.until ?? win?.until ?? date;
  const leave = input.until ? addDays(input.until, 1) : (win?.leave ?? null);
  planner.extend({ from: date, until, source, room_no, force });
  if (leave) planner.depart({ date: leave, code: 'D1', source: AUTO, planned: 1, room_no, force });
  return planner.result();
}

/**
 * «Буух» шийдвэрийн D1 өдөр (шийдвэрийн өдөр = decision): явж буй ээлжтэй хамт явна.
 * decision-оос хойш (орохгүй) тасралтгүй дараалсан өдрүүдэд хамгийн ойрын D-код (ихэвчлэн OVERTIME-ийн төлөвлөсөн /
 * автомат D1; бүртгэгдсэн явалт ч байж болно) байвал тэр өдөр — сунгалтын явах өдрийг хадгална (хоёр дахь D үүсгэхгүй);
 * байхгүй бол маргааш өглөө (decision + 1, автобус).
 */
export function overtimeLeaveDay(stays: readonly DayStay[], decision: IsoDate): IsoDate {
  const byDate = new Map(stays.map((s) => [s.date, s]));
  for (let d = addDays(decision, 1); byDate.has(d); d = addDays(d, 1)) {
    const s = byDate.get(d)!;
    if (isDepartureCode(s.code)) return d;
  }
  return addDays(decision, 1);
}
