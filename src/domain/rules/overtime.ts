// Overtime (сунгалт) — PRD §2.9, §3: дараагийн ээлж солих (аль нэг ээлж ирэх) өдөр хүртэл (орно) R,
// түүний дараах хамгийн ойрын явах өдөр D1 (автомат, planned=1). shiftchange/plan.ts-ийн OVERTIME салбартай ижил тооцоо.
// R бөглөх/хасах = StayPlanner (src/domain/schedule) — давтахгүй.
import { AUTO, StayPlanner, type DayStay, type StayPlan } from '../schedule/autofill';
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
  room_no?: string | null;
  /** Гараар зассан өдрийг ч дарах */
  force?: boolean;
}

/** Сунгах / буух шийдвэрийн stays төлөвлөгөө (нэг ажилтан). */
export function planOvertimeDecision(stays: readonly DayStay[], input: OvertimeDecisionInput): StayPlan {
  const planner = new StayPlanner(stays);
  const { date, source, room_no, force } = input;
  if (input.decision === 'leave') {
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
