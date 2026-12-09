/// <reference types="node" />
// A06-1: ээлж солилцооны уншигч + дүрэм — бодит файлаар (docs/ShiftChange.xlsx, docs/Өрөө бүртгэл.xlsx).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeEmpCode, parseAttendanceFile } from '../import';
import type { ParsedShiftChangeRow } from '../types/api';
import {
  matchShiftChangeRows,
  normalizeNote,
  normalizePhone,
  parseDateCell,
  parseShiftChangeRows,
  pickFileShiftCode,
  planShiftChange,
  readShiftChangeFile,
  resolveShiftCodeChoices,
  ShiftChangeFormatError,
  type PlanEmployee,
  type PlanStay,
  type ShiftChangePlanInput,
} from './index';

const DOCS = join(process.cwd(), 'docs');

// Seed (worker/migrations/0002_seed.sql)
const SCHEDULES = [
  { shift_code: 'A', anchor_in_date: '2026-11-04', cycle_days: 28, onsite_days: 14 },
  { shift_code: 'C', anchor_in_date: '2026-11-11', cycle_days: 28, onsite_days: 14 },
  { shift_code: 'D', anchor_in_date: '2026-11-18', cycle_days: 28, onsite_days: 14 },
  { shift_code: 'B', anchor_in_date: '2026-11-25', cycle_days: 28, onsite_days: 14 },
];
const SHIFT_CODES = ['A', 'B', 'C', 'D', 'N', 'NEW', 'W', 'S', 'BUS', 'Z'].map((code) => ({
  code,
  has_schedule: (['A', 'B', 'C', 'D'].includes(code) ? 1 : 0) as 0 | 1,
  active: 1 as const,
}));

const loadShiftChange = () => readShiftChangeFile(readFileSync(join(DOCS, 'ShiftChange.xlsx')));

/** Ирцийн файл (A02-2-ийн уншигчаар) → «одоогийн DB»: ажилтан + stays. */
function loadAttendance() {
  const att = parseAttendanceFile(readFileSync(join(DOCS, 'Өрөө бүртгэл.xlsx')));
  const employees: PlanEmployee[] = [];
  const stays: PlanStay[] = [];
  const rooms = new Set<string>();
  att.rows.forEach((r, i) => {
    const id = i + 1;
    if (r.room_no) rooms.add(r.room_no);
    employees.push({
      id, emp_code: r.emp_code, raw_id: r.raw_id, surname: r.surname || null, name: r.name,
      job_position: r.job_position, shift_code: r.shift_code, phone: null, department: null, active: 1,
    });
    for (const [date, code] of Object.entries(r.days)) {
      stays.push({ employee_id: id, date, room_no: r.room_no, raw_room: r.raw_room, code, source: 'импорт', planned: 0 });
    }
  });
  return { employees, stays, rooms: [...rooms].map((room_no) => ({ room_no, active: 1 as const })) };
}

describe('normalize', () => {
  it('ID: import-ийн хэвшүүлэлт (§2.8.4: «NEW11.11» тэмдэг → ID-гүй, «1111» биш)', () => {
    expect(normalizeEmpCode('NEW11.11').emp_code).toBeNull();
    expect(normalizeEmpCode('X17169').emp_code).toBe('17169');
  });
  it('огноо', () => {
    expect(parseDateCell(20261111)).toBe('2026-11-11');
    expect(parseDateCell('20261112')).toBe('2026-11-12');
    expect(parseDateCell(46337)).toBe('2026-11-11'); // Excel серийн дугаар
    expect(parseDateCell('2026.11.11')).toBe('2026-11-11');
    expect(parseDateCell(new Date(2026, 10, 11))).toBe('2026-11-11'); // cellDates: орон нутгийн шөнө дунд
    expect(parseDateCell(20261131)).toBeNull();
    expect(parseDateCell('2026-02-30')).toBeNull();
    expect(parseDateCell('abc')).toBeNull();
  });
  it('note, утас', () => {
    expect(normalizeNote(' r1 ')).toBe('R1');
    expect(normalizeNote('Р2')).toBe('R2'); // кирилл Р
    expect(normalizeNote('Over time')).toBe('OVERTIME');
    expect(normalizeNote('X5')).toBeNull();
    expect(normalizePhone('99054659\r\n89061343')).toBe('99054659, 89061343');
    expect(normalizePhone('99054659, 89061343')).toBe('99054659, 89061343');
    expect(normalizePhone('99054659                 89061343')).toBe('99054659, 89061343');
    expect(normalizePhone(94544544)).toBe('94544544');
  });
});

describe('ShiftChange.xlsx уншигч (PRD §2.7)', () => {
  const res = loadShiftChange();
  const rows = res.rows;
  it('хуудсыг толгойгоор таньсан', () => expect(res.sheet).toBe('2026.11.11 in'));
  it('293 мөр: 140 R1 (11/11), 135 D1 (11/12), 18 OVERTIME (11/12)', () => {
    expect(rows).toHaveLength(293);
    const by = (note: string, date: string) => rows.filter((r) => r.note === note && r.date === date).length;
    expect(by('R1', '2026-11-11')).toBe(140);
    expect(by('D1', '2026-11-12')).toBe(135);
    expect(by('OVERTIME', '2026-11-12')).toBe(18);
    expect(res.issues).toEqual([]);
  });
  it('ID: 289 нь ID-тай, 4 NEW ID-гүй; угтвартай нүд бодит утгаар', () => {
    expect(rows.filter((r) => r.emp_code).length).toBe(289);
    const noId = rows.filter((r) => !r.emp_code);
    expect(noId).toHaveLength(4);
    expect(noId.every((r) => r.shift_code === 'NEW')).toBe(true);
    const pref = rows.find((r) => r.raw_id === 'X17169')!;
    expect(pref.emp_code).toBe('17169');
    expect(rows.find((r) => r.emp_code === '02127')).toBeTruthy();
  });
  it('олон утас нэг нүдэнд, хэлтэс', () => {
    const r = rows.find((x) => x.emp_code === '05326')!;
    expect(r.phone).toBe('99054659, 89061343');
    expect(r.department).toBe('ИТХ 工程技术部');
    expect(r.room_no).toBeNull();
  });
  it('толгойгүй хуудсыг танихгүй, шалтгааныг хэлнэ', () => {
    const bad = () => parseShiftChangeRows([['Shift', 'ID', 'Овог', 'Нэр', 1, 2, 3]]);
    expect(bad).toThrow(ShiftChangeFormatError);
    expect(bad).toThrow(/note, date/);
  });
  it('ирцийн файлыг ээлж солилцоо гэж танихгүй', () => {
    expect(() => readShiftChangeFile(readFileSync(join(DOCS, 'Өрөө бүртгэл.xlsx')))).toThrow(ShiftChangeFormatError);
  });
  it('буруу note / огноо → issue (мөр planShiftChange-д зөрчил болно)', () => {
    const res = parseShiftChangeRows([
      [],
      ['Shift', 'ID', 'Ажилтны овог', 'Ажилтны нэр', 'note', 'date', 'Room'],
      ['C', 1, 'А', 'Б', 'X9', 20261111, null],
      ['C', 2, 'В', 'Г', 'R1', 'өчигдөр', null],
      ['Q', 3, 'Д', 'Е', 'd2', '2026-11-12', 912],
      [4, null, null, null, null, null, null], // зөвхөн Д/д → алгасна
    ]);
    expect(res.issues.map((i) => `${i.src_row}:${i.kind}`)).toEqual(['3:unknown_code', '4:bad_date']);
    expect(res.rows).toHaveLength(3);
    expect(res.rows[2]).toMatchObject({ note: 'D2', date: '2026-11-12', room_no: '912', shift_code: 'Q' });
  });
});

describe('тааруулалт ирцийн файлтай (PRD §2.7: 289 ID-аар, 4 NEW)', () => {
  const { rows } = loadShiftChange();
  const att = loadAttendance();
  it('293 мөр бүгд бүртгэлтэй ажилтантай таарна, хуурамч зөрчилгүй', () => {
    const m = matchShiftChangeRows(rows, att.employees);
    // «Сансархишиг 940» / «Мөнх-Эрдэнэ714» (ирц) = «Сансархишиг» / «Мөнх-Эрдэнэ» (файл) — duplicate_id биш
    expect(m.conflicts).toEqual([]);
    // Ирцийн «NEW11.11» тэмдэгтэй ажилтан ID-гүй → 4 NEW файлын мөр овог+нэрээр
    expect(att.employees.filter((e) => e.raw_id?.startsWith('NEW') && e.emp_code === null).length).toBeGreaterThan(0);
    expect(m.matches.filter((x) => x.by === 'id')).toHaveLength(289);
    expect(m.matches.filter((x) => x.by === 'name')).toHaveLength(4);
    expect(m.matches.filter((x) => x.by === 'new' || x.by === 'ambiguous')).toHaveLength(0);
    // 2103 (файл) = 02103 (ирц)
    const r = rows.find((x) => x.emp_code === '2103')!;
    const e = att.employees.find((x) => x.id === m.matches.find((y) => y.src_row === r.src_row)!.employee_id)!;
    expect(e.emp_code).toBe('02103');
  });
  it('хоосон DB бол 293 мөр → 289 ID-тай + 4 NEW шинэ ажилтан, зөрчилгүй', () => {
    const plan = planShiftChange({ rows, employees: [], schedules: SCHEDULES, shiftCodes: SHIFT_CODES, rooms: [], stays: [] });
    const m = matchShiftChangeRows(rows, []);
    expect(m.matches.filter((x) => x.by === 'new' && x.new_key!.startsWith('id:'))).toHaveLength(289);
    expect(m.matches.filter((x) => x.by === 'new' && x.new_key!.startsWith('name:'))).toHaveLength(4);
    // нэг хүн хоёр мөрөнд (17521 D1 ×2) → давхардлыг хасна
    const uniq = new Set(rows.map((r) => r.emp_code ?? `${r.surname}|${r.name}`)).size;
    expect(plan.new_employees).toHaveLength(uniq);
    expect(plan.conflicts).toEqual([]);
    expect(plan.summary.added).toBe(293);
  });
});

describe('дүрэм (PRD §2.9) — бодит файл', () => {
  const { rows } = loadShiftChange();
  const att = loadAttendance();
  const base: ShiftChangePlanInput = {
    rows,
    employees: att.employees,
    schedules: SCHEDULES,
    shiftCodes: SHIFT_CODES,
    rooms: att.rooms,
    stays: [],
    driverTypes: [{ active: 1 }, { active: 1 }],
  };

  it('ирцийн файлын төлөв дээр: өдрийн кодын өөрчлөлтгүй (A ээлжийн 24 ирэлтээс бусад нь файлтай яг таарна)', () => {
    const plan = planShiftChange({ ...base, stays: att.stays });
    expect(plan.events).toHaveLength(293);
    expect(plan.new_employees).toHaveLength(0);
    expect(plan.stay_ops).toEqual([]);
    expect(plan.ask_drivers).toBe(true);
    expect(plan.driver_date).toBe('2026-11-11');
    // Утас шинэчлэгдэнэ (ирцийн файлд утас алга)
    expect(plan.employee_patches.filter((p) => p.patch.phone).length).toBeGreaterThan(100);
    expect(plan.employee_patches.every((p) => p.patch.emp_code === undefined)).toBe(true);
    expect(plan.summary.rows).toBe(293);
  });

  it('shift_code (PRD §2.9, 2026-12-09): автоматаар солихгүй — ирцийн DB-ээс өөр 4 ажилтан (B→A 3, B→D 1) жагсаалтад', () => {
    const plan = planShiftChange({ ...base, stays: att.stays });
    expect(plan.employee_patches.some((p) => 'shift_code' in p.patch)).toBe(false);
    const pairs = plan.shift_code_changes.map((c) => `${c.old}→${c.new}`).sort();
    expect(pairs).toEqual(['B→A', 'B→A', 'B→A', 'B→D']);
    for (const c of plan.shift_code_changes) {
      const emp = att.employees.find((e) => e.id === c.employee_id)!;
      expect(c.old).toBe(emp.shift_code);
      expect(c.src_rows.map((r) => rows.find((x) => x.src_row === r)!.shift_code)).toEqual(c.src_rows.map(() => c.new));
      expect(c.label).toContain(emp.name);
    }
    // Хоосон DB: бүгд шинэ ажилтан → жагсаалт хоосон, шинэ ажилтан файлын кодоор (4 NEW)
    const fresh = planShiftChange({ ...base, employees: [] });
    expect(fresh.shift_code_changes).toEqual([]);
    expect(fresh.new_employees.filter((n) => n.employee.shift_code === 'NEW')).toHaveLength(4);
    expect(fresh.new_employees.every((n) => n.employee.shift_code)).toBe(true);
  });

  it('хоосон төлөвөөс: R1 → өөрийн ээлжийн явах өдрийн өмнөх өдөр хүртэл R, D1, OVERTIME', () => {
    const plan = planShiftChange(base);
    const codesOf = (src_row: number) =>
      Object.fromEntries(
        plan.stay_ops.filter((o) => o.op === 'upsert' && o.employee_id === plan.events.find((e) => e.src_row === src_row)!.employee_id).map((o) => [o.date, o.op === 'upsert' ? o.code : null]),
      );
    const rowOf = (f: (r: ParsedShiftChangeRow) => boolean) => rows.find(f)!.src_row;
    // C: 11/11 R1, 11/12–11/25 R (C 11/26-нд явна)
    const c = codesOf(rowOf((r) => r.shift_code === 'C' && r.note === 'R1'));
    expect(c['2026-11-11']).toBe('R1');
    expect(Object.keys(c)).toHaveLength(15);
    expect(c['2026-11-25']).toBe('R');
    expect(c['2026-11-26']).toBeUndefined();
    // A (ээлжийн бусаар 11/11): 11/18 хүртэл R (A 11/19-нд явна) — хэрэглэгчийн шийдвэр
    const a = codesOf(rowOf((r) => r.shift_code === 'A' && r.note === 'R1'));
    expect(Object.keys(a)).toHaveLength(8);
    expect(a['2026-11-18']).toBe('R');
    // NEW (хуваарьгүй): тэр өдөр ирж буй C-ээр → 11/25 хүртэл
    const n = codesOf(rowOf((r) => r.shift_code === 'NEW' && r.note === 'R1'));
    expect(Object.keys(n)).toHaveLength(15);
    // D1: зөвхөн тэр өдөр
    const d = codesOf(rowOf((r) => r.shift_code === 'B' && r.note === 'D1'));
    expect(d).toEqual({ '2026-11-12': 'D1' });
    // OVERTIME: 11/12–11/18 R, 11/19 D1 (planned)
    const o = codesOf(rowOf((r) => r.note === 'OVERTIME'));
    expect(Object.keys(o)).toHaveLength(8);
    expect(o['2026-11-18']).toBe('R');
    expect(o['2026-11-19']).toBe('D1');
    const leave = plan.stay_ops.find((x) => x.op === 'upsert' && x.date === '2026-11-19');
    expect(leave && leave.op === 'upsert' && leave.planned).toBe(1);

    const upserts = plan.stay_ops.filter((x) => x.op === 'upsert');
    expect(upserts.filter((x) => x.op === 'upsert' && x.code === 'R1')).toHaveLength(140);
    expect(upserts.filter((x) => x.op === 'upsert' && x.code === 'D1' && x.date === '2026-11-12')).toHaveLength(134);
    // 17521 файлд хоёр удаа D1 (мөр 206, 277) → нэг л бичилт + анхааруулга
    expect(plan.warnings.filter((w) => w.includes('давхардсан'))).toHaveLength(1);
    // Файлын код = «ээлж солилцоо»; StayPlanner-ийн бөглөсөн R ба төлөвлөсөн D1 = «автомат»
    expect(upserts.filter((x) => x.op === 'upsert' && x.code === 'R1').every((x) => x.source === 'ээлж солилцоо')).toBe(true);
    expect(upserts.filter((x) => x.op === 'upsert' && x.planned === 1).every((x) => x.source === 'автомат')).toBe(true);
  });

  it('ирцийн файлын ор хоногтой тулгах: C/NEW ирэлт, B/D/A явалт, OVERTIME — ирцийнхтэй ижил код', () => {
    const plan = planShiftChange(base);
    const fileCode = new Map(att.stays.map((s) => [`${s.employee_id}|${s.date}`, s.code]));
    let same = 0;
    let diff = 0;
    for (const op of plan.stay_ops) {
      if (op.op !== 'upsert' || op.employee_id === null) continue;
      if (fileCode.get(`${op.employee_id}|${op.date}`) === op.code) same++;
      else diff++;
    }
    // Зөрүү = зөвхөн A ээлжийн 24 хүний 11/19–11/25-ийг бид бөглөөгүй (зөрүү биш); бөглөсөн бүх өдөр ирцтэй таарна.
    expect(diff).toBe(0);
    expect(same).toBe(plan.stay_ops.length);
  });
});

describe('дүрэм — тусгай тохиолдол', () => {
  const emp = (id: number, emp_code: string | null, surname: string, name: string, shift_code: string | null): PlanEmployee => ({
    id, emp_code, raw_id: emp_code, surname, name, job_position: null, shift_code, phone: null, department: null, active: 1,
  });
  const row = (src_row: number, p: Partial<ParsedShiftChangeRow>): ParsedShiftChangeRow => ({
    src_row, shift_code: 'C', emp_code: null, raw_id: null, surname: 'Бат', name: 'Дорж', job_position: null,
    phone: null, department: null, note: 'R1', date: '2026-11-11', room_no: null, ...p,
  });
  const base = (over: Partial<ShiftChangePlanInput>): ShiftChangePlanInput => ({
    rows: [], employees: [], schedules: SCHEDULES, shiftCodes: SHIFT_CODES,
    rooms: [{ room_no: '101', active: 1 }, { room_no: '824', active: 1 }], stays: [], ...over,
  });

  it('гараар зассан өдрийг дарахгүй → зөрчил; overwrite-оор дарна', () => {
    const stays: PlanStay[] = [
      { employee_id: 1, date: '2026-11-15', room_no: '101', raw_room: null, code: 'R1', source: 'гараар', planned: 0 },
    ];
    const input = base({ rows: [row(2, { emp_code: '5' })], employees: [emp(1, '5', 'Бат', 'Дорж', 'C')], stays });
    const plan = planShiftChange(input);
    expect(plan.conflicts.map((c) => c.kind)).toEqual(['manual_edit_differs']);
    expect(plan.stay_ops.some((o) => o.date === '2026-11-15')).toBe(false);
    expect(plan.diff[0].status).toBe('зөрчилтэй');
    const forced = planShiftChange({ ...input, overwrite_manual_rows: [2] });
    expect(forced.stay_ops.find((o) => o.date === '2026-11-15')).toMatchObject({ op: 'upsert', code: 'R' });
  });

  it('өрөө: бөглөсөн → тэр өрөө; хоосон → өмнөх өрөө; шинэ өрөөгүй → null', () => {
    const stays: PlanStay[] = [
      { employee_id: 1, date: '2026-10-20', room_no: '101', raw_room: null, code: 'R', source: 'импорт', planned: 0 },
    ];
    const plan = planShiftChange(
      base({
        rows: [
          row(2, { emp_code: '5' }),
          row(3, { surname: 'Шинэ', name: 'Хүн', shift_code: 'NEW', room_no: '824' }),
          row(4, { surname: 'Өрөөгүй', name: 'Хүн', shift_code: 'NEW' }),
        ],
        employees: [emp(1, '5', 'Бат', 'Дорж', 'C')],
        stays,
      }),
    );
    const rooms = (f: (o: (typeof plan.stay_ops)[number]) => boolean) => new Set(plan.stay_ops.filter(f).map((o) => (o.op === 'upsert' ? o.room_no : 'x')));
    expect(rooms((o) => o.employee_id === 1)).toEqual(new Set(['101']));
    expect(rooms((o) => o.new_key === 'name:шинэ хүн')).toEqual(new Set(['824']));
    expect(rooms((o) => o.new_key === 'name:өрөөгүй хүн')).toEqual(new Set([null]));
    expect(plan.new_employees).toHaveLength(2);
    expect(plan.new_employees[0].employee.shift_code).toBe('NEW');
    expect(plan.summary.added).toBe(2);
  });

  it('D1 → хойших R-ийг хасна (гараар зассан дээр зогсоно)', () => {
    const stays: PlanStay[] = ['12', '13', '14', '15'].map((d, i) => ({
      employee_id: 1, date: `2026-11-${d}`, room_no: '101', raw_room: null, code: 'R',
      source: i === 3 ? 'гараар' : 'автомат', planned: 1,
    }));
    const plan = planShiftChange(
      base({ rows: [row(2, { emp_code: '5', note: 'D1', date: '2026-11-12' })], employees: [emp(1, '5', 'Бат', 'Дорж', 'B')], stays }),
    );
    expect(plan.stay_ops.map((o) => `${o.op}:${o.date}`)).toEqual(['upsert:2026-11-12', 'delete:2026-11-13', 'delete:2026-11-14']);
    expect(plan.conflicts.map((c) => c.kind)).toEqual(['manual_edit_differs']);
  });

  it('танигдаагүй note/код/өрөө, огноо → зөрчил; ID-гүй ажилтанд жинхэнэ ID', () => {
    const plan = planShiftChange(
      base({
        rows: [
          row(2, { note: 'X9' }),
          row(3, { date: '' }),
          row(4, { shift_code: 'Q', room_no: '999', emp_code: '777', raw_id: 'X777' }),
        ],
        employees: [emp(1, null, 'Бат', 'Дорж', null)],
      }),
    );
    expect(plan.conflicts.map((c) => `${c.src_row}:${c.kind}`)).toEqual(['2:unknown_code', '3:bad_date', '4:unknown_code', '4:unknown_room']);
    expect(plan.employee_patches[0].patch).toMatchObject({ emp_code: '777', raw_id: 'X777' });
    expect(plan.summary.conflicts).toBe(3);
  });

  it('ижил нэртэй 2 хүн → сонгуулна; нэг ID өөр нэр → зөрчил', () => {
    const input = base({
      rows: [row(2, {}), row(3, { emp_code: '9', surname: 'Өөр', name: 'Нэр' })],
      employees: [emp(1, null, 'Бат', 'Дорж', 'C'), emp(2, null, 'бат', 'дорж ', 'C'), emp(3, '09', 'Сүх', 'Бат', 'C')],
    });
    const plan = planShiftChange(input);
    expect(plan.conflicts.map((c) => `${c.src_row}:${c.kind}`)).toEqual(['2:ambiguous_name', '3:duplicate_id']);
    expect(plan.conflicts[0].candidates).toEqual([
      { employee_id: 1, label: 'Бат Дорж' },
      { employee_id: 2, label: 'бат дорж' },
    ]);
    expect(plan.stay_ops.every((o) => o.employee_id === 3)).toBe(true);
    // choose_employee шийдвэр → сонгосон ажилтанд бичнэ
    const chosen = planShiftChange({ ...input, chosen_employees: [{ src_row: 2, employee_id: 2 }] });
    expect(chosen.conflicts.map((c) => `${c.src_row}:${c.kind}`)).toEqual(['3:duplicate_id']);
    expect(chosen.stay_ops.some((o) => o.employee_id === 2)).toBe(true);
  });

  it('сунгасан ажилтан шинэ файлд явах/OVERTIME-д алга, R-ээрээ үлдсэн → шийдвэр асууна', () => {
    const stays: PlanStay[] = [
      { employee_id: 1, date: '2026-11-18', room_no: '101', raw_room: null, code: 'R', source: 'ээлж солилцоо', planned: 1 },
      { employee_id: 2, date: '2026-11-18', room_no: '101', raw_room: null, code: 'R', source: 'ээлж солилцоо', planned: 1 },
    ];
    const plan = planShiftChange(
      base({
        rows: [row(2, { emp_code: '2', surname: 'Б', name: 'Б', note: 'OVERTIME', date: '2026-11-19' }), row(3, { emp_code: '3', surname: 'В', name: 'В', date: '2026-11-18' })],
        employees: [emp(1, '1', 'А', 'А', 'B'), emp(2, '2', 'Б', 'Б', 'B'), emp(3, '3', 'В', 'В', 'D')],
        stays,
        previousOvertime: [{ employee_id: 1, date: '2026-11-12' }, { employee_id: 2, date: '2026-11-12' }],
        driverTypes: [{ active: 0 }],
      }),
    );
    expect(plan.pending_overtime_decisions).toEqual([{ employee_id: 1, label: 'А А (1)', since: '2026-11-12' }]);
    expect(plan.ask_drivers).toBe(false);
    // OVERTIME 11/19 (Пүрэв) → 11/25 (B ирэх Лхагва) хүртэл R, 11/26 D1
    const o = plan.stay_ops.filter((x) => x.employee_id === 2 && x.op === 'upsert');
    expect(o.at(-1)).toMatchObject({ date: '2026-11-26', code: 'D1', planned: 1 });
  });
});

describe('ээлжийн кодын зөрүү ба сонголт (codes.ts, PRD §2.9 2026-12-09)', () => {
  const emp = (id: number, shift_code: string | null): PlanEmployee => ({
    id, emp_code: String(id), raw_id: String(id), surname: 'Овог', name: `Нэр${id}`, job_position: null, shift_code,
    phone: null, department: null, active: 1,
  });
  const row = (src_row: number, emp_code: string, p: Partial<ParsedShiftChangeRow>): ParsedShiftChangeRow => ({
    src_row, shift_code: 'C', emp_code, raw_id: emp_code, surname: 'Овог', name: `Нэр${emp_code}`, job_position: null,
    phone: null, department: null, note: 'R1', date: '2026-11-11', room_no: null, ...p,
  });
  const plan = (rows: ParsedShiftChangeRow[], employees: PlanEmployee[]) =>
    planShiftChange({ rows, employees, schedules: SCHEDULES, shiftCodes: SHIFT_CODES, rooms: [], stays: [] });

  it('хамгийн сүүлийн огноо (тэнцвэл их src_row); танигдаагүй/хоосон кодыг алгасна', () => {
    const known = (c: string) => SHIFT_CODES.some((s) => s.code === c);
    expect(
      pickFileShiftCode(
        [
          { src_row: 9, date: '2026-11-11', shift_code: 'A' },
          { src_row: 3, date: '2026-11-12', shift_code: 'B' },
          { src_row: 4, date: '2026-11-12', shift_code: 'D' },
          { src_row: 10, date: '2026-11-20', shift_code: 'Q' },
          { src_row: 11, date: '2026-11-21', shift_code: null },
        ],
        known,
      ),
    ).toEqual({ value: 'D', src_rows: [3, 4, 9] });
    expect(pickFileShiftCode([{ src_row: 1, date: '2026-11-11', shift_code: 'Q' }], known)).toBeNull();
  });

  it('old=null, хуваарьтай → хуваарьгүй (A→NEW) ч жагсаана; ижил код, шинэ ажилтан орохгүй; stays файлын кодоор', () => {
    const p = plan(
      [
        row(2, '1', { shift_code: 'A' }), // null → A
        row(3, '2', { shift_code: 'NEW' }), // A → NEW (хуваарьгүй)
        row(4, '3', { shift_code: 'C' }), // C = C
        row(5, '4', { shift_code: 'B', note: 'D1', date: '2026-11-12' }), // C → B (сүүлийн огноо)
        row(6, '4', { shift_code: 'C' }),
        row(7, '99', { shift_code: 'D' }), // шинэ ажилтан
      ],
      [emp(1, null), emp(2, 'A'), emp(3, 'C'), emp(4, 'C')],
    );
    expect(p.shift_code_changes).toEqual([
      { employee_id: 1, label: 'Овог Нэр1 (1)', src_rows: [2], old: null, new: 'A' },
      { employee_id: 2, label: 'Овог Нэр2 (2)', src_rows: [3], old: 'A', new: 'NEW' },
      { employee_id: 4, label: 'Овог Нэр4 (4)', src_rows: [5, 6], old: 'C', new: 'B' },
    ]);
    expect(p.employee_patches.some((x) => 'shift_code' in x.patch)).toBe(false);
    expect(p.warnings.filter((w) => w.includes('ээлжийг өөрчлөөгүй'))).toEqual([]);
    expect(p.new_employees.map((n) => n.employee.shift_code)).toEqual(['D']);
    // Stays төлөвлөлт файлын мөрийг дагана: ажилтан 1 (DB-д ээлжгүй) A-гаар ирсэн → A 11/19-нд явна → 11/18 хүртэл R
    const e1 = p.stay_ops.filter((o) => o.employee_id === 1 && o.op === 'upsert').map((o) => o.date);
    expect(e1.at(-1)).toBe('2026-11-18');
    expect(p.events.find((e) => e.src_row === 2)?.shift_code).toBe('A');
  });

  it('сонголт: apply → солих, false/байхгүй → хэвээр; жагсаалтад байхгүй / давхардсан → алдаа', () => {
    const changes = plan([row(2, '1', { shift_code: 'A' }), row(3, '2', { shift_code: 'B' })], [emp(1, 'C'), emp(2, 'D')]).shift_code_changes;
    expect(changes.map((c) => c.employee_id)).toEqual([1, 2]);
    expect(resolveShiftCodeChoices(changes, [])).toEqual({ apply: [], error: null });
    expect(resolveShiftCodeChoices(changes, [{ employee_id: 1, apply: true }, { employee_id: 2, apply: false }])).toEqual({
      apply: [changes[0]],
      error: null,
    });
    expect(resolveShiftCodeChoices(changes, [{ employee_id: 3, apply: true }]).error).toMatch(/#3/);
    expect(resolveShiftCodeChoices(changes, [{ employee_id: 1, apply: true }, { employee_id: 1, apply: false }]).error).toMatch(/давхардсан/);
  });
});
