import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import type { ParsedShiftChangeRow } from '../types/api';
import {
  ShiftChangeFormatError,
  empCodeKey,
  matchEmployees,
  normalizeEmpCode,
  normalizeNote,
  normalizePhone,
  normalizeShiftCode,
  overtimeUntil,
  parseDateCell,
  parseShiftChangeSheet,
  pendingOvertimeDecisions,
  pickShiftChangeSheet,
  planShiftChange,
  type EmployeeRef,
  type SheetCells,
} from './index';

// vitest-ийг repo-гийн root-оос ажиллуулна (npm run verify)
const readSheets = (file: string): Record<string, SheetCells> => {
  const wb = XLSX.readFile(`docs/${file}`);
  return Object.fromEntries(
    wb.SheetNames.map((n) => [n, XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: true, defval: null })]),
  );
};

describe('normalize', () => {
  it('ID (PRD §2.8)', () => {
    expect(normalizeEmpCode(2103)).toBe('2103');
    expect(normalizeEmpCode('02103')).toBe('02103');
    expect(normalizeEmpCode('X17169')).toBe('17169');
    expect(normalizeEmpCode(' 12 345 ')).toBe('12345');
    expect(normalizeEmpCode('NEW')).toBeNull();
    expect(normalizeEmpCode('NEW11.11')).toBeNull(); // ирцийн файлд бодитоор байгаа
    expect(normalizeEmpCode('шинэ 11/04')).toBeNull();
    expect(normalizeEmpCode('Харуул')).toBeNull();
    expect(normalizeEmpCode(null)).toBeNull();
    expect(empCodeKey('02103')).toBe(empCodeKey('2103'));
  });
  it('shift code, note (PRD §2.5)', () => {
    expect(normalizeShiftCode('Bus')).toBe('BUS');
    expect(normalizeShiftCode('В')).toBe('B'); // кирилл
    expect(normalizeShiftCode(' new ')).toBe('NEW');
    expect(normalizeNote('r1')).toBe('R1');
    expect(normalizeNote('Overtime')).toBe('OVERTIME');
    expect(normalizeNote('OT')).toBe('OVERTIME');
    expect(normalizeNote('Р2')).toBe('R2'); // кирилл Р
    expect(normalizeNote('R4')).toBeNull();
    expect(normalizeNote('')).toBeNull();
  });
  it('date', () => {
    expect(parseDateCell(20261111)).toBe('2026-11-11');
    expect(parseDateCell('20261112')).toBe('2026-11-12');
    expect(parseDateCell(46337)).toBe('2026-11-11'); // Excel серийн
    expect(parseDateCell('2026.11.11')).toBe('2026-11-11');
    expect(parseDateCell(new Date(2026, 10, 11))).toBe('2026-11-11');
    expect(parseDateCell(20261131)).toBeNull();
    expect(parseDateCell('маргааш')).toBeNull();
  });
  it('phone: нэг нүдэнд олон', () => {
    expect(normalizePhone(94544544)).toBe('94544544');
    expect(normalizePhone('99054659\r\n89061343')).toBe('99054659, 89061343');
    expect(normalizePhone('99054659, 89061343')).toBe('99054659, 89061343');
    expect(normalizePhone('99054659                 89061343')).toBe('99054659, 89061343');
    expect(normalizePhone('99054659 89061343 ')).toBe('99054659, 89061343');
    expect(normalizePhone('  ')).toBeNull();
  });
  it('overtime → дараагийн Лхагва (оруулна)', () => {
    expect(overtimeUntil('2026-11-12')).toBe('2026-11-18'); // Пүрэв → Лхагва
    expect(overtimeUntil('2026-11-11')).toBe('2026-11-18'); // Лхагва → дараагийн Лхагва
    expect(overtimeUntil('2026-12-30')).toBe('2027-01-06');
  });
});

describe('reader — бодит docs/ShiftChange.xlsx (PRD §2.7)', () => {
  const sheets = readSheets('ShiftChange.xlsx');
  const name = pickShiftChangeSheet(sheets)!;
  const res = parseShiftChangeSheet(sheets[name], { knownShiftCodes: ['A', 'B', 'C', 'D', 'N', 'NEW', 'W', 'S', 'BUS', 'Z'] });

  it('толгойгоор танина, 293 мөр, алдаагүй', () => {
    expect(name).toBe('2026.11.11 in');
    expect(res.header_row).toBe(1);
    expect(res.issues).toEqual([]);
    expect(res.rows).toHaveLength(293);
  });
  it('140 R1 (11/11), 135 D1 (11/12), 18 OVERTIME (11/12)', () => {
    const count = (note: string, date: string) => res.rows.filter((r) => r.note === note && r.date === date).length;
    expect(count('R1', '2026-11-11')).toBe(140);
    expect(count('D1', '2026-11-12')).toBe(135);
    expect(count('OVERTIME', '2026-11-12')).toBe(18);
  });
  it('ID: 289 ID-тай, 4 NEW (ID-гүй)', () => {
    expect(res.rows.filter((r) => r.emp_code != null)).toHaveLength(289);
    const noId = res.rows.filter((r) => r.emp_code == null);
    expect(noId).toHaveLength(4);
    expect(noId.every((r) => r.shift_code === 'NEW')).toBe(true);
    const first = res.rows[0];
    expect(first).toMatchObject({ src_row: 3, shift_code: 'C', emp_code: '2103', surname: 'Чулуунбаатар', phone: '94544544' });
    expect(res.rows.find((r) => r.raw_id === '05326')!.phone).toBe('99054659, 89061343');
  });
  // Ирцийн файл (том range) — нэг удаа уншина
  const attSheets = readSheets('Өрөө бүртгэл.xlsx');
  const att = Object.values(attSheets)[0];

  it('ирцийн файл бол толгой танигдахгүй', () => {
    expect(pickShiftChangeSheet(attSheets)).toBeNull();
    expect(() => parseShiftChangeSheet(att)).toThrow(ShiftChangeFormatError);
  });

  // Ирцийн файлын ажилтнуудыг «одоогийн DB» гэж авч тулгана
  const employees: EmployeeRef[] = [];
  att.slice(1).forEach((r, i) => {
    const code = normalizeEmpCode(r[2]);
    if (!r[4]) return;
    if (code != null && employees.some((e) => empCodeKey(e.emp_code) === empCodeKey(code))) return;
    employees.push({ id: i + 1, emp_code: code, surname: String(r[3] ?? '').trim(), name: String(r[4]).trim() });
  });
  const match = matchEmployees(res.rows, employees);

  it('289 нь ирцийн файлтай ID-аар, 4 NEW нь овог+нэрээр таарна (NEW11.11 / NEW11.04 мөрүүд)', () => {
    expect(match.conflicts.map((c) => c.message)).toEqual([]);
    expect(match.matches.filter((m) => m.by === 'id')).toHaveLength(289);
    expect(match.matches.filter((m) => m.by === 'name')).toHaveLength(4);
    expect(match.matches.filter((m) => m.by === 'new')).toHaveLength(0);
  });

  it('ирцийн файлгүй (хоосон DB) бол 293 мөр → 289 + 4 шинэ ажилтан', () => {
    const plan = planShiftChange(res.rows, matchEmployees(res.rows, []));
    // нэг хүн ирэх + явах мөрөнд давхар орж болно → давхардлыг хасна
    const uniq = new Set(res.rows.map((r) => r.emp_code ?? `${r.surname}|${r.name}`)).size;
    expect(plan.new_employees).toBe(uniq);
    expect(plan.actions.filter((a) => a.kind === 'in' && a.room.mode === 'none')).toHaveLength(140);
  });

  it('төлөвлөгөө: in/out/overtime, өрөөний шийдвэр, шинэ ажилтан', () => {
    const plan = planShiftChange(res.rows, match);
    const kinds = plan.actions.reduce<Record<string, number>>((a, x) => ((a[x.kind] = (a[x.kind] ?? 0) + 1), a), {});
    expect(kinds).toEqual({ in: 140, out: 135, overtime: 18 });
    expect(plan.new_employees).toBe(0);
    expect(plan.skipped_rows).toEqual([]);
    const ins = plan.actions.filter((a) => a.kind === 'in');
    expect(ins.every((a) => a.room.mode === 'keep')).toBe(true); // Room багана хоосон, бүгд бүртгэлтэй
    const ot = plan.actions.filter((a) => a.kind === 'overtime');
    expect(ot.every((a) => a.from === '2026-11-12' && a.until === '2026-11-18')).toBe(true);
  });
});

describe('rules — тусгай тохиолдол', () => {
  const row = (p: Partial<ParsedShiftChangeRow>): ParsedShiftChangeRow => ({
    src_row: 2, shift_code: 'C', emp_code: null, raw_id: null, surname: 'Бат', name: 'Дорж',
    job_position: null, phone: null, department: null, note: 'R1', date: '2026-11-11', room_no: null, ...p,
  });
  const emps: EmployeeRef[] = [
    { id: 1, emp_code: '02103', surname: 'Чулуунбаатар', name: 'Мандалнасан' },
    { id: 2, emp_code: null, surname: 'Бат', name: 'Дорж' },
    { id: 3, emp_code: '500', surname: 'Ган', name: 'Сүх' },
    { id: 4, emp_code: '501', surname: 'Ган', name: 'Сүх' },
  ];

  it('ID таарсан ч нэр өөр → duplicate_id', () => {
    const r = matchEmployees([row({ emp_code: '2103', surname: 'Өөр', name: 'Хүн' })], emps);
    expect(r.conflicts[0].kind).toBe('duplicate_id');
    expect(r.matches[0].by).toBe('conflict');
  });
  it('файл дотор нэг ID хоёр нэр → хоёулаа зөрчил', () => {
    const r = matchEmployees([row({ src_row: 2, emp_code: '9' }), row({ src_row: 3, emp_code: '09', name: 'Өөр' })], []);
    expect(r.conflicts.map((c) => c.related_rows)).toEqual([[3], [2]]);
  });
  it('ID-гүй ижил нэртэй 2 → ambiguous_name; ID-гүй нэг → нэрээр', () => {
    expect(matchEmployees([row({ surname: 'Ган', name: 'Сүх' })], emps).conflicts[0].kind).toBe('ambiguous_name');
    expect(matchEmployees([row({})], emps).matches[0]).toMatchObject({ employee_id: 2, by: 'name' });
  });
  it('шинэ ID-тай боловч өмнө ID-гүй бүртгэгдсэн → нэрээр таарна', () => {
    expect(matchEmployees([row({ emp_code: '777' })], emps).matches[0]).toMatchObject({ employee_id: 2, by: 'name' });
  });
  it('өрөө бөглөсөн → assign; утас, хэлтэс өөрчлөгдсөнийг л patch', () => {
    const rows = [row({ room_no: '824', phone: '99112233', department: 'УОХ' })];
    const plan = planShiftChange(rows, matchEmployees(rows, emps), {
      employees: [{ id: 2, phone: '99112233', department: 'ИТХ' }],
    });
    expect(plan.actions[0]).toMatchObject({ kind: 'in', employee_id: 2, room: { mode: 'assign', room_no: '824' } });
    expect(plan.employee_patches).toEqual([{ src_row: 2, employee_id: 2, fields: { department: 'УОХ' } }]);
  });
  it('шинэ хүн ирэх + явах 2 мөр → нэг шинэ ажилтан', () => {
    const rows = [row({ surname: 'Шинэ', src_row: 2 }), row({ surname: 'Шинэ', src_row: 3, note: 'D1', date: '2026-11-12' })];
    expect(planShiftChange(rows, matchEmployees(rows, emps)).new_employees).toBe(1);
  });
  it('буруу note / огноо → issue, мөр орохгүй', () => {
    const cells: SheetCells = [
      ['Shift', 'ID', 'Ажилтны овог', 'Ажилтны нэр', 'note', 'date', 'Room'],
      ['C', 1, 'А', 'Б', 'X9', 20261111, null],
      ['C', 2, 'В', 'Г', 'R1', 'өчигдөр', null],
      ['Q', 3, 'Д', 'Е', 'd2', '2026-11-12', 912],
    ];
    const res = parseShiftChangeSheet(cells, { knownShiftCodes: ['C'] });
    expect(res.issues.map((i) => i.kind)).toEqual(['unknown_note', 'bad_date', 'unknown_shift_code']);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({ note: 'D2', date: '2026-11-12', room_no: '912', shift_code: 'Q' });
  });
  it('сунгагдсан ч энэ удаа out/OVERTIME-д байхгүй → асуух', () => {
    const rows = [row({ note: 'OVERTIME', date: '2026-11-19' })];
    const plan = planShiftChange(rows, matchEmployees(rows, emps));
    const prev = [
      { employee_id: 2, label: 'Бат Дорж', since: '2026-11-12' },
      { employee_id: 3, label: 'Ган Сүх', since: '2026-11-12' },
    ];
    expect(pendingOvertimeDecisions(prev, plan).map((e) => e.employee_id)).toEqual([3]);
  });
});
