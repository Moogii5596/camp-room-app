// Хугацаагаар тайлан (PRD §6.2 «Хугацаагаар тайлан»): эхлэх–дуусах огноо → сар бүрийн «Ирц» хуудас
// (хугацаанаас гадуурх өдрийг хасаж, дүнг дахин бодно) + «Өөрчлөлт» + «Хураангуй» (from..to).
import { attendanceRowTotals, type CodeFlags } from '../rules/meals';
import type { IsoDate, IsoMonth } from '../types/api';
import type { AttendanceReportInput } from './attendanceSheet';
import type { StayCodeFlags } from './codes';

/** from..to-г хамарсан сарууд ('YYYY-MM'), өсөх дарааллаар. */
export function monthsInRange(from: IsoDate, to: IsoDate): IsoMonth[] {
  if (to < from) throw new Error('Дуусах огноо эхлэхээс өмнө байна');
  const out: IsoMonth[] = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  const end = to.slice(0, 7);
  for (;;) {
    const cur = `${y}-${String(m).padStart(2, '0')}`;
    out.push(cur);
    if (cur >= end) break;
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** Сарын «Ирц»-ийг from..to-оор тайрна: гадуурх өдрийг хасаж, кодын тоо/хоол/ор хоногийг дахин бодно. Хоосон мөрийг хасна. */
export function clipAttendance(report: AttendanceReportInput, from: IsoDate, to: IsoDate, stayCodes: readonly StayCodeFlags[]): AttendanceReportInput {
  const bit = (n: number) => (n ? 1 : 0);
  const flags: CodeFlags[] = stayCodes.map((s) => ({ code: s.code, breakfast: bit(s.breakfast), lunch: bit(s.lunch), dinner: bit(s.dinner), bed_night: bit(s.bed_night) }));
  const rows = report.rows.flatMap((r) => {
    const days = Object.fromEntries(Object.entries(r.days).filter(([d]) => d >= from && d <= to));
    if (Object.keys(days).length === 0) return [];
    return [{ ...r, days, ...attendanceRowTotals(days, flags) }];
  });
  return { ...report, rows };
}
