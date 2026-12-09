/// <reference types="node" />
// A02-3: ирцийн зөрүү (diffAttendance) — жижиг жишээ + бодит файл (docs/Өрөө бүртгэл.xlsx).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ParsedAttendanceRow } from '../types/api';
import {
  blockOfRoom,
  countDailyCodes,
  countConflicts,
  diffAttendance,
  isBlockingConflict,
  parseAttendanceFile,
  type DiffAttendanceInput,
  type DiffEmployee,
  type DiffStay,
} from './index';

const STAY_CODES = ['R', 'R1', 'R2', 'R3', 'D1', 'D2', 'D3'];
const SHIFT_CODES = ['A', 'B', 'C', 'D', 'N', 'NEW', 'W', 'S', 'BUS', 'Z'];
const SCHEDULES = [
  { shift_code: 'A', anchor_in_date: '2026-11-04', cycle_days: 28, onsite_days: 14, pair_code: 'D' },
  { shift_code: 'C', anchor_in_date: '2026-11-11', cycle_days: 28, onsite_days: 14, pair_code: 'B' },
  { shift_code: 'D', anchor_in_date: '2026-11-18', cycle_days: 28, onsite_days: 14, pair_code: 'A' },
  { shift_code: 'B', anchor_in_date: '2026-11-25', cycle_days: 28, onsite_days: 14, pair_code: 'C' },
];

/** Plan-ийг «DB»-д хэрэглэнэ (шинэ ажилтанд id олгоно) — commit-ийг дуурайна. */
function applyPlan(input: DiffAttendanceInput, res: ReturnType<typeof diffAttendance>) {
  const employees: DiffEmployee[] = input.employees.map((e) => ({ ...e }));
  let nextId = Math.max(0, ...employees.map((e) => e.id)) + 1;
  const keyToId = new Map<string, number>();
  for (const n of res.plan.new_employees) {
    const id = nextId++;
    keyToId.set(n.new_key, id);
    employees.push({ id, ...n.employee });
  }
  for (const p of res.plan.employee_patches) {
    const e = employees.find((x) => x.id === p.employee_id)!;
    for (const f of p.fields) (e as Record<string, unknown>)[f.field] = f.new;
  }
  const stays = new Map(input.stays.map((s) => [`${s.employee_id}|${s.date}`, { ...s }]));
  for (const w of res.plan.stay_writes) {
    const employee_id = w.employee_id ?? keyToId.get(w.new_key!)!;
    for (const d of w.writes) {
      const k = `${employee_id}|${d.date}`;
      if (d.after) stays.set(k, { employee_id, date: d.date, ...d.after });
      else stays.delete(k);
    }
  }
  const rooms = [...input.rooms, ...res.plan.new_rooms.map((r) => ({ room_no: r.room_no }))];
  return { ...input, employees, stays: [...stays.values()], rooms, resolutions: [] };
}

const row = (over: Partial<ParsedAttendanceRow>): ParsedAttendanceRow => ({
  src_row: 2, room_no: '101', raw_room: null, shift_code: 'A', emp_code: '500', raw_id: null,
  surname: 'Бат', name: 'Болд', job_position: null, days: {}, ...over,
});
const base = (over: Partial<DiffAttendanceInput>): DiffAttendanceInput => ({
  rows: [], month: '2026-11', employees: [], stays: [], rooms: [{ room_no: '101' }, { room_no: '102' }],
  shiftCodes: SHIFT_CODES, stayCodes: STAY_CODES, schedules: SCHEDULES, ...over,
});
const emp = (over: Partial<DiffEmployee>): DiffEmployee => ({
  id: 1, emp_code: '500', raw_id: null, surname: 'Бат', name: 'Болд', job_position: null, shift_code: 'A', ...over,
});
const stay = (date: string, code: string, source: DiffStay['source'] = 'импорт', room_no: string | null = '101'): DiffStay => ({
  employee_id: 1, date, room_no, raw_room: null, code, source, planned: 0,
});

describe('diffAttendance — дүрмүүд', () => {
  it('шинэ ажилтан + өдрүүд; хоёр дахь удаа өөрчлөлтгүй', () => {
    const input = base({ rows: [row({ days: { '2026-11-04': 'R1', '2026-11-05': 'R' } })] });
    const r = diffAttendance(input);
    expect(r.diff[0].status).toBe('шинэ');
    expect(r.plan.new_employees).toHaveLength(1);
    expect(r.plan.stay_writes[0].writes.map((w) => w.after?.code)).toEqual(['R1', 'R']);
    const again = diffAttendance(applyPlan(input, r));
    expect(again.diff[0].status).toBe('өөрчлөлтгүй');
  });

  it('эхний тэггүй ID-аар тааруулж, файлын бүтэн хэлбэр (02103), албан тушаал шинэчилнэ', () => {
    const r = diffAttendance(base({
      employees: [emp({ emp_code: '2103' })],
      rows: [row({ emp_code: '02103', job_position: 'Жолооч' })],
    }));
    expect(r.diff[0]).toMatchObject({ status: 'өөрчлөгдсөн', employee_id: 1 });
    expect(r.plan.employee_patches[0].fields).toEqual([
      { field: 'job_position', old: null, new: 'Жолооч' },
      { field: 'emp_code', old: '2103', new: '02103' },
    ]);
  });

  it('нэг ID: нэрийн цифр/тэмдэгтийн зөрүү зөрчил биш; өөр нэр → duplicate_id, choose_employee → нэрийг шинэчилнэ', () => {
    const employees = [emp({ name: 'Сансархишиг' })];
    const loose = diffAttendance(base({ employees, rows: [row({ name: 'Сансархишиг 940' })] }));
    expect(loose.conflicts).toEqual([]);
    expect(loose.diff[0].status).toBe('өөрчлөлтгүй');
    const other = base({ employees, rows: [row({ surname: 'Өөр', name: 'Хүн' })] });
    expect(diffAttendance(other).conflicts.map((c) => c.kind)).toEqual(['duplicate_id']);
    const chosen = diffAttendance({ ...other, resolutions: [{ src_row: 2, action: 'choose_employee', employee_id: 1 }] });
    expect(chosen.conflicts).toEqual([]);
    expect(chosen.plan.employee_patches[0].fields.map((f) => f.field)).toEqual(['surname', 'name']);
  });

  it('choose_employee: өөр ажилтанд байгаа ID-г оноохгүй (§2.8), анхааруулна', () => {
    const r = diffAttendance(base({
      employees: [emp({ id: 1, emp_code: null }), emp({ id: 2, emp_code: null }), emp({ id: 3, emp_code: '777', surname: 'Дорж', name: 'Сүх' })],
      rows: [row({ emp_code: '777' })],
      resolutions: [{ src_row: 2, action: 'choose_employee', employee_id: 1 }],
    }));
    expect(r.conflicts).toEqual([]);
    expect(r.plan.employee_patches.flatMap((p) => p.fields.map((f) => f.field))).not.toContain('emp_code');
    expect(r.warnings.some((w) => w.includes('777'))).toBe(true);
  });

  it('written: анхдагчаар шийдэгдэх зөрчилтэй мөр ч бичигдэх тоонд орно; дарсан гараарх өдөр тэмдэглэгдэнэ', () => {
    const input = base({
      employees: [emp({})],
      stays: [stay('2026-11-01', 'R', 'гараар')],
      rows: [row({ days: { '2026-11-01': 'R2', '2026-11-02': 'R' } }), row({ src_row: 3, emp_code: '9', name: 'Х', room_no: '999' })],
    });
    const r = diffAttendance(input);
    expect(r.summary).toMatchObject({ added: 0, changed: 0, conflicts: 2 });
    expect(r.written).toEqual({ added: 1, changed: 1 });
    const ow = diffAttendance({ ...input, resolutions: [{ src_row: 2, action: 'overwrite' }] });
    expect(ow.plan.stay_writes[0].writes.map((w) => [w.date, w.overwrite_manual ?? false])).toEqual([['2026-11-01', true], ['2026-11-02', false]]);
  });

  it('идэвхгүй ажилтан (буцаасан импорт) файлд ирвэл active → 1', () => {
    const r = diffAttendance(base({ employees: [emp({ active: 0 })], rows: [row({})] }));
    expect(r.diff[0].status).toBe('өөрчлөгдсөн');
    expect(r.plan.employee_patches[0].fields).toEqual([{ field: 'active', old: '0', new: '1' }]);
    expect(diffAttendance(base({ employees: [emp({ active: 1 })], rows: [row({})] })).diff[0].status).toBe('өөрчлөлтгүй');
  });

  it('файлд хоосон өдөр: импорт/автоматыг устгана, ээлж солилцоог үлдээнэ; гараар → зөрчил', () => {
    const input = base({
      employees: [emp({})],
      stays: [stay('2026-11-01', 'R'), stay('2026-11-02', 'R', 'автомат'), stay('2026-11-03', 'R', 'ээлж солилцоо'),
        stay('2026-11-04', 'R', 'гараар'), stay('2026-11-05', 'R', 'гараар')],
      rows: [row({ days: { '2026-11-05': 'R', '2026-11-06': 'D1' } })],
    });
    const r = diffAttendance(input);
    expect(r.plan.stay_writes[0].writes.map((w) => [w.date, w.after?.code ?? null])).toEqual([
      ['2026-11-01', null], ['2026-11-02', null], ['2026-11-06', 'D1'],
    ]);
    expect(r.conflicts.map((c) => [c.kind, c.date])).toEqual([['manual_edit_differs', '2026-11-04']]);
    expect(r.diff[0].status).toBe('зөрчилтэй');
    expect(r.conflicts.some(isBlockingConflict)).toBe(false);
    const ow = diffAttendance({ ...input, resolutions: [{ src_row: 2, action: 'overwrite' }] });
    expect(ow.conflicts).toEqual([]);
    expect(ow.plan.stay_writes[0].writes.map((w) => w.date)).toContain('2026-11-04');
  });

  it('танигдаагүй код, өрөө, давхардсан ID, ambiguous', () => {
    const r = diffAttendance(base({
      employees: [emp({ id: 1, emp_code: null }), emp({ id: 2, emp_code: null }), emp({ id: 3, emp_code: '700', surname: 'Дорж', name: 'Сүх' })],
      rows: [
        row({ src_row: 2, emp_code: null, days: { '2026-11-01': 'X' } }),
        row({ src_row: 3, emp_code: '700', surname: 'Өөр', name: 'Хүн', shift_code: 'Q' }),
        row({ src_row: 4, emp_code: '900', surname: 'А', name: 'Б', room_no: '924' }),
        row({ src_row: 5, emp_code: '900', surname: 'В', name: 'Г' }),
        row({ src_row: 6, emp_code: '901', surname: 'Ц', name: 'Ч', room_no: '1012', days: { '2026-11-01': 'R' } }),
      ],
    }));
    expect(countConflicts(r.conflicts)).toEqual({ ambiguous_name: 1, unknown_code: 2, duplicate_id: 3, unknown_room: 2 });
    expect(r.conflicts.find((c) => c.kind === 'ambiguous_name')?.candidates?.map((c) => c.employee_id)).toEqual([1, 2]);
    // шийдээгүй өрөө → room_no NULL + raw_room
    expect(r.plan.stay_writes.find((w) => w.src_row === 6)?.writes[0].after).toMatchObject({ room_no: null, raw_room: '1012' });
    const ok = diffAttendance(base({
      employees: [emp({ id: 1, emp_code: null }), emp({ id: 2, emp_code: null })],
      rows: [row({ src_row: 2, emp_code: null }), row({ src_row: 6, emp_code: '901', surname: 'Ц', name: 'Ч', room_no: '1012' })],
      resolutions: [{ src_row: 2, action: 'choose_employee', employee_id: 2 }, { src_row: 6, action: 'add_room' }],
    }));
    expect(ok.conflicts).toEqual([]);
    expect(ok.plan.new_rooms).toEqual([{ room_no: '1012', block_no: 10, room_size: 4, occupant_kind: 'үндсэн', src_row: 6 }]);
  });

  it('skip / edit', () => {
    const input = base({ rows: [row({ src_row: 2, shift_code: 'Q' }), row({ src_row: 3, emp_code: '501', shift_code: 'Q' })] });
    expect(diffAttendance(input).conflicts).toHaveLength(2);
    const r = diffAttendance({
      ...input,
      resolutions: [{ src_row: 2, action: 'skip' }, { src_row: 3, action: 'edit', patch: { shift_code: 'B' } }],
    });
    expect(r.conflicts).toEqual([]);
    expect(r.summary).toMatchObject({ rows: 2, added: 1, skipped: 1 });
    expect(r.plan.new_employees[0].employee.shift_code).toBe('B');
  });

  it('блок', () => {
    expect([blockOfRoom('101'), blockOfRoom('924'), blockOfRoom('101A'), blockOfRoom('1012'), blockOfRoom('12')]).toEqual([1, 9, 1, 10, 1]);
  });
});

describe('diffAttendance — бодит файл', () => {
  const att = parseAttendanceFile(readFileSync(resolve(__dirname, '../../../docs/Өрөө бүртгэл.xlsx')));
  const seedRooms = [...readFileSync(resolve(__dirname, '../../../worker/migrations/0002_seed.sql'), 'utf8').matchAll(/^\('(\w+)', \d+,/gm)]
    .map((m) => m[1]);
  const rooms = [...new Set([...seedRooms, ...att.rows.map((r) => r.room_no).filter((x): x is string => !!x)])].map((room_no) => ({ room_no }));
  const input = base({ rows: att.rows, month: att.month!, rooms });

  it('хоосон DB → 619 мөр, өдөр бүрийн код = Excel-ийн нийт; дахин → бүгд өөрчлөлтгүй', () => {
    const t0 = performance.now();
    const r = diffAttendance(input);
    const ms = performance.now() - t0;
    expect(r.diff).toHaveLength(619);
    expect(r.conflicts.filter(isBlockingConflict)).toEqual([]);
    expect(r.plan.new_employees).toHaveLength(619);
    const planned: Record<string, Record<string, number>> = {};
    for (const w of r.plan.stay_writes) for (const d of w.writes) {
      const byDate = (planned[d.after!.code] ??= {});
      byDate[d.date] = (byDate[d.date] ?? 0) + 1;
    }
    expect(planned).toEqual(countDailyCodes(att.rows));
    for (const code of ['R', 'R1', 'D1']) for (const [date, n] of Object.entries(att.footer_totals[code])) expect(planned[code]?.[date] ?? 0).toBe(n);
    expect(r.warnings.length).toBeGreaterThan(0); // хазайсан өрөө (PRD §6.2: 18)
    expect(ms).toBeLessThan(1000);

    const again = diffAttendance(applyPlan(input, r));
    expect(again.diff.filter((d) => d.status !== 'өөрчлөлтгүй')).toEqual([]);
    expect(again.plan.stay_writes).toEqual([]);
    expect(again.plan.employee_patches).toEqual([]);
  });
});
