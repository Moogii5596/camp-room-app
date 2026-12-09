import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { buildReportWorkbook, clipAttendance, monthsInRange, type AttendanceReportInput, type StayCodeFlags } from './index';

const CODES: StayCodeFlags[] = [
  { code: 'R', breakfast: 1, lunch: 1, dinner: 1, bed_night: 1 },
  { code: 'R1', breakfast: 0, lunch: 0, dinner: 1, bed_night: 1 },
  { code: 'D1', breakfast: 1, lunch: 0, dinner: 0, bed_night: 0 },
];
const row = (days: Record<string, string>) => ({
  room_no: '701', shift_code: 'A', emp_code: '02103', surname: 'Бат', name: 'Болд', job_position: null, days,
  code_counts: {}, bed_nights: 0, breakfast: 0, lunch: 0, dinner: 0,
});

describe('monthsInRange', () => {
  it('сар дамнасан', () => expect(monthsInRange('2026-11-20', '2027-01-05')).toEqual(['2026-11', '2026-12', '2027-01']));
  it('нэг сар', () => expect(monthsInRange('2026-11-01', '2026-11-30')).toEqual(['2026-11']));
  it('буруу дараалал', () => expect(() => monthsInRange('2026-12-01', '2026-11-01')).toThrow());
});

describe('clipAttendance', () => {
  const rep: AttendanceReportInput = {
    month: '2026-11',
    rows: [row({ '2026-11-04': 'R1', '2026-11-05': 'R', '2026-11-06': 'R', '2026-11-19': 'D1' }), row({ '2026-11-01': 'R' })],
  };
  it('гадуурх өдрийг хасаж дүнг дахин бодно, хоосон мөрийг хасна', () => {
    const c = clipAttendance(rep, '2026-11-05', '2026-11-19', CODES);
    expect(c.rows).toHaveLength(1);
    expect(c.rows[0].days).toEqual({ '2026-11-05': 'R', '2026-11-06': 'R', '2026-11-19': 'D1' });
    expect(c.rows[0]).toMatchObject({ bed_nights: 2, breakfast: 3, lunch: 2, dinner: 2, code_counts: { R: 2, D1: 1 } });
  });
  it('сар бүр тусдаа «Ирц» хуудас', () => {
    const wb = buildReportWorkbook({ stayCodes: CODES, attendanceMonths: [rep, { month: '2026-12', rows: [row({ '2026-12-01': 'R' })] }] });
    expect(wb.SheetNames).toEqual(['2026 November', '2026 December']);
    expect(XLSX.utils.sheet_to_json(wb.Sheets['2026 December'], { header: 1 }).length).toBeGreaterThan(1);
  });
});
