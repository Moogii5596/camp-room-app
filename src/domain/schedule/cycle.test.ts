import { describe, expect, it } from 'vitest';
import { addDays, diffDays, eachDay, monthRange, ubToday, weekday } from './dates';
import {
  cyclePhase,
  departureForArrival,
  nextArrival,
  nextChangeDay,
  nextDeparture,
  projectRange,
  projectedCode,
  rotationAt,
  rotationsBetween,
  shiftsArrivingOn,
  shiftsDepartingOn,
  shiftsOnsite,
  validateSchedule,
  type ShiftSchedule,
} from './cycle';

// worker/migrations/0002_seed.sql-ийн анхны утга (PRD §3 хүснэгт)
export const SEED: ShiftSchedule[] = [
  { shift_code: 'A', anchor_in_date: '2026-11-04', cycle_days: 28, onsite_days: 14 },
  { shift_code: 'C', anchor_in_date: '2026-11-11', cycle_days: 28, onsite_days: 14 },
  { shift_code: 'D', anchor_in_date: '2026-11-18', cycle_days: 28, onsite_days: 14 },
  { shift_code: 'B', anchor_in_date: '2026-11-25', cycle_days: 28, onsite_days: 14 },
];
const by = (c: string) => SEED.find((s) => s.shift_code === c)!;

describe('dates', () => {
  it('addDays / diffDays across month and year', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(diffDays('2026-11-04', '2026-12-02')).toBe(28);
  });
  it('weekday: 11/04 Лхагва, 11/05 Пүрэв', () => {
    expect(weekday('2026-11-04')).toBe(3);
    expect(weekday('2026-11-05')).toBe(4);
  });
  it('eachDay, monthRange', () => {
    expect(eachDay('2026-11-29', '2026-12-01')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01']);
    expect(monthRange('2026-11')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(monthRange('2028-02').to).toBe('2028-02-29');
  });
  it('rejects invalid dates', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow();
    expect(() => addDays('2026/11/01', 1)).toThrow();
  });
  it('ubToday = UTC+8', () => {
    expect(ubToday(new Date('2026-11-18T15:59:00Z'))).toBe('2026-11-18');
    expect(ubToday(new Date('2026-11-18T16:00:00Z'))).toBe('2026-11-19');
  });
});

describe('cycle (PRD §3 table)', () => {
  it('явах ба дараагийн ирэх өдөр PRD-ийн хүснэгттэй таарна', () => {
    const table: Array<[string, string, string, string]> = [
      ['A', '2026-11-04', '2026-11-19', '2026-12-02'],
      ['C', '2026-11-11', '2026-11-26', '2026-12-09'],
      ['D', '2026-11-18', '2026-12-03', '2026-12-16'],
      ['B', '2026-11-25', '2026-12-10', '2026-12-23'],
    ];
    for (const [code, inDate, out, next] of table) {
      const s = by(code);
      expect(departureForArrival(s, inDate)).toBe(out);
      expect(nextArrival(s, inDate)).toBe(next);
      expect(rotationAt(s, inDate)).toEqual({ shift_code: code, in_date: inDate, out_date: out });
      expect(weekday(inDate)).toBe(3); // Лхагва ирнэ
      expect(weekday(out)).toBe(4); // Пүрэв явна
    }
  });

  it('R1, 14 өдөр R, 15 дахь өдөр D1', () => {
    const codes = projectRange(by('A'), '2026-11-01', '2026-11-30');
    expect(codes[0]).toEqual({ date: '2026-11-04', code: 'R1' });
    expect(codes.filter((c) => c.code === 'R')).toHaveLength(14);
    expect(codes.at(-1)).toEqual({ date: '2026-11-19', code: 'D1' });
    expect(projectedCode(by('A'), '2026-11-20')).toBeNull();
    expect(projectedCode(by('A'), '2026-12-02')).toBe('R1');
  });

  it('anchor-оос өмнөх огноо (сөрөг зөрүү)', () => {
    // B: 11/25 anchor → өмнөх ээлж 10/28 ирж 11/12 явна (ирцийн файл: 95 B мөр 11/12 D1)
    expect(rotationAt(by('B'), '2026-11-01')).toEqual({ shift_code: 'B', in_date: '2026-10-28', out_date: '2026-11-12' });
    expect(projectedCode(by('D'), '2026-11-05')).toBe('D1');
    expect(cyclePhase(by('D'), '2026-11-05')).toBe(15);
  });

  it('ээлжийн бусаар ирсэн: өөрийн ээлжтэйгээ явна (PRD §3 дүрэм 2)', () => {
    expect(departureForArrival(by('B'), '2026-12-02')).toBe('2026-12-10');
    // амралтын үеэр ирвэл дараагийн өөрийн явах өдөр
    expect(departureForArrival(by('A'), '2026-11-25')).toBe('2026-12-17');
    // явах өдрөө ирсэн бол дараагийн мөчлөгийнх
    expect(nextDeparture(by('A'), '2026-11-19')).toBe('2026-12-17');
    expect(nextDeparture(by('A'), '2026-11-19', true)).toBe('2026-11-19');
  });

  it('ээлж солих өдрийн самбар: 11/04 A ирж, 11/05 D явна; 11/11 C, 11/12 B (PRD §3)', () => {
    expect(shiftsArrivingOn(SEED, '2026-11-04')).toEqual(['A']);
    expect(shiftsDepartingOn(SEED, '2026-11-05')).toEqual(['D']);
    expect(shiftsArrivingOn(SEED, '2026-11-11')).toEqual(['C']);
    expect(shiftsDepartingOn(SEED, '2026-11-12')).toEqual(['B']);
    expect(shiftsArrivingOn(SEED, '2026-11-12')).toEqual([]);
    // хос ээлж (A↔D, B↔C): зөвхөн ирэх оройд (R1) хоёулаа кемпт — нөгөө нь маргааш өглөө явна
    for (const d of eachDay('2026-11-01', '2027-02-28')) {
      const on = shiftsOnsite(SEED, d);
      const arriving = shiftsArrivingOn(SEED, d);
      expect(on).toHaveLength(2 + arriving.length);
      if (on.includes('A') && on.includes('D')) expect(arriving.some((c) => c === 'A' || c === 'D')).toBe(true);
      if (on.includes('B') && on.includes('C')) expect(arriving.some((c) => c === 'B' || c === 'C')).toBe(true);
    }
  });

  it('overtime: дараагийн ээлж солих өдөр (Лхагва)', () => {
    expect(nextChangeDay(SEED, '2026-11-12')).toBe('2026-11-18');
    expect(nextChangeDay(SEED, '2026-11-05')).toBe('2026-11-11');
    expect(nextChangeDay([], '2026-11-05')).toBeNull();
  });

  it('rotationsBetween', () => {
    expect(rotationsBetween(by('A'), '2026-11-10', '2026-12-31').map((r) => r.in_date)).toEqual([
      '2026-11-04',
      '2026-12-02',
      '2026-12-30',
    ]);
  });

  it('validateSchedule', () => {
    expect(validateSchedule(by('A'))).toEqual([]);
    expect(validateSchedule({ ...by('A'), onsite_days: 27 })).toHaveLength(1);
    expect(validateSchedule({ ...by('A'), cycle_days: 0 })).not.toHaveLength(0);
    expect(validateSchedule({ ...by('A'), anchor_in_date: '2026-13-01' })).toHaveLength(1);
  });
});
