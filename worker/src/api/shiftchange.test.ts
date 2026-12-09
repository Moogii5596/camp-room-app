import { describe, expect, it } from 'vitest';
import { checkLeaveDate, leaveDateDefault, parseDecisions } from './shiftchange';

const today = '2026-12-09';
const stay = (date: string, code: string, source = 'автомат', planned: 0 | 1 = 1) => ({
  employee_id: 1,
  date,
  code,
  source: source as never,
  planned,
  room_no: '801',
  raw_room: null,
});

describe('parseDecisions: leave date', () => {
  it('leave + date хүлээж авна; date-гүй бол undefined', () => {
    const d = parseDecisions(
      [
        { employee_id: 1, decision: 'leave', date: '2026-12-10' },
        { employee_id: 2, decision: 'leave' },
      ],
      today,
    );
    expect(d.map((x) => x.date)).toEqual(['2026-12-10', undefined]);
  });
  it('extend + date → 400', () => {
    expect(() => parseDecisions([{ employee_id: 1, decision: 'extend', date: '2026-12-10' }], today)).toThrow(/зөвхөн буухад/);
  });
  it('буруу огноо, today+35-аас хойш → 400', () => {
    expect(() => parseDecisions([{ employee_id: 1, decision: 'leave', date: '2026-13-01' }], today)).toThrow();
    expect(() => parseDecisions([{ employee_id: 1, decision: 'leave', date: '2027-01-14' }], today)).toThrow(/35 хоног/);
    expect(parseDecisions([{ employee_id: 1, decision: 'leave', date: '2027-01-13' }], today)[0].date).toBe('2027-01-13');
  });
  it('өнгөрсөн өдөр зөвшөөрнө (since-ээс хойш)', () => {
    expect(parseDecisions([{ employee_id: 1, decision: 'leave', date: '2026-12-01' }], today)[0].date).toBe('2026-12-01');
  });
});

describe('checkLeaveDate: since < date', () => {
  it('since-тэй тэнцүү эсвэл өмнө → 400', () => {
    expect(() => checkLeaveDate('2026-12-03', '2026-12-03', 0)).toThrow(/сунгасан өдрөөс/);
    expect(() => checkLeaveDate('2026-12-02', '2026-12-03', 0)).toThrow();
  });
  it('since-ээс хойш эсвэл since байхгүй → OK', () => {
    expect(() => checkLeaveDate('2026-12-04', '2026-12-03', 0)).not.toThrow();
    expect(() => checkLeaveDate('2026-11-01', null, 0)).not.toThrow();
  });
});

describe('leaveDateDefault (PRD §2.9: Лхагва R үргэлжилж, D1 = Пүрэв)', () => {
  const outs = [
    { date: '2026-12-11', shift_code: 'A' },
    { date: '2026-12-10', shift_code: 'B' },
    { date: '2026-12-12', shift_code: 'A' },
  ];
  it('1) ажилтны ээлжийн кодтой out-ийн MIN', () => {
    expect(leaveDateDefault({ outs, shift_code: 'A', stays: [], today })).toBe('2026-12-11');
  });
  it('2) ижил ээлжгүй / shift_code NULL → аливаа out-ийн MIN', () => {
    expect(leaveDateDefault({ outs, shift_code: 'C', stays: [], today })).toBe('2026-12-10');
    expect(leaveDateDefault({ outs, shift_code: null, stays: [], today })).toBe('2026-12-10');
  });
  it('3) out алга → overtimeLeaveDay (төлөвлөсөн D, үгүй бол маргааш)', () => {
    const stays = [stay('2026-12-09', 'R'), stay('2026-12-10', 'R'), stay('2026-12-11', 'D1')];
    expect(leaveDateDefault({ outs: [], shift_code: 'A', stays, today })).toBe('2026-12-11');
    expect(leaveDateDefault({ outs: [], shift_code: 'A', stays: [], today })).toBe('2026-12-10');
  });
});
