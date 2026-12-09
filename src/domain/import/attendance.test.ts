/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AttendanceParseError, buildEmployeeIndex, countDailyCodes, detectFileKind, empCodeKey, matchEmployee,
  missingStates, normalizeEmpCode, normalizeRoom, normalizeShiftCode, normalizeStayCode, parseAttendanceFile,
  parseAttendanceGrid, parseMonthFromSheetName, readWorkbook, summarizeMissing, type SheetGrid,
} from './index';

const docs = resolve(__dirname, '../../../docs');
const attendanceBytes = readFileSync(resolve(docs, 'Өрөө бүртгэл.xlsx'));
const shiftChangeBytes = readFileSync(resolve(docs, 'ShiftChange.xlsx'));

describe('normalize (§2.8, §2.5)', () => {
  it('ID', () => {
    expect(normalizeEmpCode(2103)).toEqual({ emp_code: '2103', raw_id: null });
    expect(normalizeEmpCode('02103')).toEqual({ emp_code: '02103', raw_id: null });
    expect(normalizeEmpCode(' 021 03 ')).toEqual({ emp_code: '02103', raw_id: '021 03' });
    expect(normalizeEmpCode('S18408')).toEqual({ emp_code: '18408', raw_id: 'S18408' });
    expect(normalizeEmpCode('X17169')).toEqual({ emp_code: '17169', raw_id: 'X17169' });
    expect(normalizeEmpCode('NEW10.28')).toEqual({ emp_code: null, raw_id: 'NEW10.28' });
    expect(normalizeEmpCode('ШИНЭ')).toEqual({ emp_code: null, raw_id: 'ШИНЭ' });
    expect(normalizeEmpCode('  ')).toEqual({ emp_code: null, raw_id: null });
    expect(empCodeKey('02103')).toBe(empCodeKey('2103'));
    expect(empCodeKey('000')).toBe('0');
  });
  it('ээлж, өдрийн код, өрөө', () => {
    expect(normalizeShiftCode('В')).toBe('B'); // кирилл
    expect(normalizeShiftCode('Bus')).toBe('BUS');
    expect(normalizeShiftCode(' new ')).toBe('NEW');
    expect(normalizeShiftCode('')).toBeNull();
    expect(normalizeStayCode('r1')).toBe('R1');
    expect(normalizeStayCode('Д1')).toBe('D1');
    expect(normalizeRoom(101)).toEqual({ room_no: '101', raw_room: null });
    expect(normalizeRoom(' 924 ')).toEqual({ room_no: '924', raw_room: null });
    expect(normalizeRoom('рбарам')).toEqual({ room_no: null, raw_room: 'рбарам' });
    expect(normalizeRoom(null)).toEqual({ room_no: null, raw_room: null });
  });
  it('сар', () => {
    expect(parseMonthFromSheetName('2026 November')).toBe('2026-11');
    expect(parseMonthFromSheetName('Dec 2026')).toBe('2026-12');
    expect(parseMonthFromSheetName('2027.01')).toBe('2027-01');
    expect(parseMonthFromSheetName('2026 оны 11 сар')).toBe('2026-11');
    expect(parseMonthFromSheetName('Sheet1')).toBeNull();
  });
});

describe('бодит ирцийн файл (docs/Өрөө бүртгэл.xlsx)', () => {
  const res = parseAttendanceFile(attendanceBytes);

  it('төрөл, сар', () => {
    expect(detectFileKind(readWorkbook(attendanceBytes))?.kind).toBe('attendance');
    expect(res.month).toBe('2026-11');
  });

  it('§2.3 тоонууд', () => {
    expect(res.rows).toHaveLength(619);
    expect(new Set(res.rows.filter((r) => r.room_no).map((r) => r.room_no)).size).toBe(103);
    expect(res.rows.filter((r) => r.emp_code?.startsWith('0'))).toHaveLength(26);
    expect(res.rows.filter((r) => r.emp_code == null)).toHaveLength(28);
    expect(res.rows.filter((r) => r.emp_code == null && r.raw_id == null)).toHaveLength(11);
    expect(res.rows.filter((r) => r.emp_code == null && r.raw_id != null)).toHaveLength(17);
    const m = summarizeMissing(res.rows);
    expect(m.no_room).toBe(15);
    expect(m.room_unrecognized).toBe(1);
    expect(res.rows.find((r) => r.raw_room)?.raw_room).toBe('рбарам');
    expect(m.no_id + m.id_marker).toBe(28);
    // Шинэчилсэн файлд (13:44) ээлж бүгд бөглөгдсөн; кирилл «В» → B
    expect(m.no_shift).toBe(0);
    expect(res.rows.filter((r) => r.shift_code === 'S')).toHaveLength(6);
    expect(res.rows.filter((r) => r.shift_code === 'BUS')).toHaveLength(7);
    expect(res.rows.filter((r) => r.shift_code === 'Z')).toHaveLength(0);
    expect(res.issues.filter((i) => i.kind === 'unknown_code')).toEqual([]);
    expect(res.skipped).toEqual([]);
  });

  it('ID угтвар, тэг хадгалсан', () => {
    const r = res.rows.find((x) => x.emp_code === '02103');
    expect(r).toMatchObject({ room_no: '103', shift_code: 'C', surname: 'Чулуунбаатар', name: 'Мандалнасан' });
    expect(res.rows.find((x) => x.raw_id === 'S18408')?.emp_code).toBe('18408');
  });

  it('өдөр бүрийн код = Excel-ийн доод мөрийн өдрийн нийт', () => {
    const counted = countDailyCodes(res.rows);
    const footer = res.footer_totals;
    expect(Object.keys(footer).sort()).toEqual(['D1', 'D2', 'D3', 'R', 'R1', 'R2', 'TOTAL']);
    for (const code of ['R', 'R1', 'R2', 'D1', 'D2', 'D3']) {
      for (const [date, n] of Object.entries(footer[code])) expect([code, date, counted[code]?.[date] ?? 0]).toEqual([code, date, n]);
    }
    for (const [date, n] of Object.entries(footer.TOTAL)) {
      const sum = Object.values(counted).reduce((s, byDate) => s + (byDate[date] ?? 0), 0);
      expect([date, sum]).toEqual([date, n]);
    }
    const total = (code: string) => Object.values(counted[code] ?? {}).reduce((a, b) => a + b, 0);
    expect([total('R'), total('R1'), total('D1'), total('D3')]).toEqual([6255, 291, 302, 2]);
    // 11-р сар 30 хоногтой — 31 дэх өдөр огноо болохгүй
    expect(Object.keys(footer.R)).toHaveLength(30);
  });

  it('давхардсан ID — зөвхөн зөрчлөөр, мөр алдагдахгүй', () => {
    for (const i of res.issues.filter((x) => x.kind === 'duplicate_id')) {
      expect(i.related_rows?.length).toBeGreaterThan(0);
    }
  });

  it('тохиргоонд байхгүй код, өрөө → зөрчил', () => {
    const r = parseAttendanceFile(attendanceBytes, { shiftCodes: ['A', 'B', 'C', 'D'], knownRooms: ['101'] });
    const unknownShift = r.issues.filter((i) => i.kind === 'unknown_code' && i.field === 'shift');
    expect(new Set(unknownShift.map((i) => i.value))).toEqual(new Set(['NEW', 'N', 'S', 'BUS', 'W']));
    expect(r.issues.some((i) => i.kind === 'unknown_room' && i.value === '924')).toBe(true);
  });

  it('ээлж солилцооны файлыг ирц гэж уншихгүй', () => {
    expect(detectFileKind(readWorkbook(shiftChangeBytes))?.kind).toBe('shiftchange');
    expect(() => parseAttendanceFile(shiftChangeBytes)).toThrow(AttendanceParseError);
  });
});

describe('жижиг тор', () => {
  const head = ['', 'Shift', 'ID', 'Овог', 'Нэр', 'Албан тушаал', ...Array.from({ length: 31 }, (_, i) => i + 1)];
  const mk = (name: string, rows: unknown[][]): SheetGrid => ({
    name,
    grid: [head, ...rows].map((r) => r.map((v) => (v == null || v === '' ? null : { v: v as string | number }))),
  });

  it('сар уншигдахгүй бол асууна; 31-нд код → day_out_of_month; хоосон мөр алгасна', () => {
    const sheet = mk('Sheet1', [
      [101, 'A', 5, 'Бат', 'Болд', null, 'R', ...Array(29).fill(null), 'R'],
      [102, null, null, null, null, null, 'R'],
      [null, null, 'NEW', 'Дорж', 'Сүх', null],
    ]);
    expect(parseAttendanceGrid(sheet).month).toBeNull();
    const res = parseAttendanceGrid(sheet, { month: '2026-11' });
    expect(res.rows.map((r) => r.src_row)).toEqual([2, 4]);
    expect(res.rows[0].days).toEqual({ '2026-11-01': 'R' });
    expect(res.issues.map((i) => i.kind)).toEqual(['day_out_of_month']);
    expect(res.skipped).toEqual([{ src_row: 3, reason: 'blank' }]);
    expect(missingStates(res.rows[1])).toEqual(['no_room', 'no_shift', 'id_marker', 'no_position', 'absent_month']);
  });

  it('нэг ID хоёр өөр нэр → duplicate_id', () => {
    const res = parseAttendanceGrid(mk('2026 November', [
      [101, 'A', '02103', 'Бат', 'Болд', null, 'R'],
      [102, 'B', 2103, 'Дорж', 'Сүх', null, 'R'],
    ]));
    expect(res.issues.filter((i) => i.kind === 'duplicate_id').map((i) => i.related_rows)).toEqual([[3], [2]]);
  });
});

describe('matchEmployee (§2.8)', () => {
  const idx = buildEmployeeIndex([
    { id: 1, emp_code: '02103', surname: 'Чулуунбаатар', name: 'Мандалнасан' },
    { id: 2, emp_code: null, surname: 'Лхагвадорж', name: 'Амархүү' },
    { id: 3, emp_code: '500', surname: 'Бат', name: 'Болд' },
  ]);
  it('эхний тэггүй ID', () => {
    expect(matchEmployee({ emp_code: '2103', surname: 'Чулуунбаатар', name: 'Мандалнасан' }, idx)).toEqual({ kind: 'id', employee_id: 1, name_differs: false });
    expect(matchEmployee({ emp_code: '2103', surname: 'Өөр', name: 'Хүн' }, idx)).toEqual({ kind: 'id', employee_id: 1, name_differs: true });
  });
  it('ID-гүй → нэрээр; жинхэнэ ID ирвэл оноох', () => {
    expect(matchEmployee({ emp_code: null, surname: ' лхагвадорж ', name: 'Амархүү' }, idx)).toEqual({ kind: 'name', employee_id: 2, assign_code: false });
    expect(matchEmployee({ emp_code: '777', surname: 'Лхагвадорж', name: 'Амархүү' }, idx)).toEqual({ kind: 'name', employee_id: 2, assign_code: true });
    expect(matchEmployee({ emp_code: '888', surname: 'Бат', name: 'Болд' }, idx)).toEqual({ kind: 'new' });
    expect(matchEmployee({ emp_code: null, surname: 'Шинэ', name: 'Хүн' }, idx)).toEqual({ kind: 'new' });
  });
});
