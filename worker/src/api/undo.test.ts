import { describe, expect, it } from 'vitest';
import { dependentConflicts, dependentProbes, findConflicts, planUndo, toStayValue, type CurrentState, type UndoTarget } from './undo';
import { mainRoom } from './reports';
import { ubRangeUtc } from './history';

const sv = (code: string, room_no: string | null = '805', source = 'гараар') => ({ code, room_no, raw_room: null, source, planned: 0 });
let nextId = 1;
const row = (p: Partial<UndoTarget> & { action: string }): UndoTarget => ({
  id: nextId++,
  employee_id: null,
  field: null,
  old_value: null,
  new_value: null,
  date: null,
  row_key: null,
  ...p,
});
const J = (v: unknown) => JSON.stringify(v);

describe('planUndo', () => {
  it('per-day stays: эхний old-ийг сэргээж, сүүлийн new-тэй тулгана', () => {
    const plan = planUndo([
      row({ action: 'stay.insert', employee_id: 7, field: 'stays.2026-11-10', new_value: J(sv('R1')) }),
      row({ action: 'stay.update', employee_id: 7, field: 'stays.2026-11-11', old_value: J(sv('D1')), new_value: J(sv('R')) }),
    ]);
    expect(plan.stays).toEqual([
      { employee_id: 7, date: '2026-11-10', restore: null, expect: sv('R1') },
      { employee_id: 7, date: '2026-11-11', restore: sv('D1'), expect: sv('R') },
    ]);
    expect(plan.done).toHaveLength(2);
  });

  it('bulk stays + import: employee.create → идэвхгүй, shift_changes → устгана, import.commit → тэмдэг', () => {
    const rows = [
      row({ action: 'employee.create', employee_id: 9, new_value: '{}' }),
      row({ action: 'stays.bulk', employee_id: 9, field: 'stays', old_value: J({ '2026-11-01': null, '2026-11-02': sv('R') }), new_value: J({ '2026-11-01': sv('R1'), '2026-11-02': null }) }),
      row({ action: 'shift_changes.insert', employee_id: 9, row_key: '12' }),
      row({ action: 'rooms.insert', row_key: '999' }),
      row({ action: 'import.commit', row_key: '3', new_value: '{}' }),
      row({ action: 'mystery.thing' }),
    ];
    const plan = planUndo(rows);
    expect(plan.deactivate).toEqual([
      { table: 'employees', key: '9' },
      { table: 'rooms', key: '999' },
    ]);
    expect(plan.stays).toEqual([
      { employee_id: 9, date: '2026-11-01', restore: null, expect: sv('R1') },
      { employee_id: 9, date: '2026-11-02', restore: sv('R'), expect: null },
    ]);
    expect(plan.deleteShiftChanges).toEqual([12]);
    expect(plan.markers).toHaveLength(1);
    expect(plan.skipped.map((s) => s.action)).toEqual(['mystery.thing']);
    expect(plan.done).toHaveLength(5);
  });

  it('талбар: employee.update, <table>.update; танихгүй талбарыг алгасна', () => {
    const plan = planUndo([
      row({ action: 'employee.update', employee_id: 1, field: 'phone', old_value: '1', new_value: '2' }),
      row({ action: 'employee.update', employee_id: 1, field: 'phone', old_value: '2', new_value: '3' }),
      row({ action: 'shift_schedule.update', row_key: 'A', field: 'cycle_days', old_value: '28', new_value: '21' }),
      row({ action: 'rooms.update', row_key: '805', field: 'DROP TABLE', old_value: '1', new_value: '2' }),
    ]);
    expect(plan.fields).toEqual([
      { table: 'employees', key: '1', field: 'phone', restore: '1', expect: '3' },
      { table: 'shift_schedule', key: 'A', field: 'cycle_days', restore: '28', expect: '21' },
    ]);
    expect(plan.skipped).toHaveLength(1);
  });

  it('legacy утга ({code, room_no, source})', () => {
    expect(toStayValue({ code: 'R', room_no: 805, source: 'импорт' })).toEqual({ code: 'R', room_no: '805', raw_room: null, source: 'импорт', planned: 0 });
    expect(toStayValue(null)).toBeNull();
  });
});

describe('findConflicts', () => {
  it('одоогийн утга сүүлд бичсэнээс өөр бол зөрчил', () => {
    const plan = planUndo([
      row({ action: 'stay.insert', employee_id: 7, field: 'stays.2026-11-10', new_value: J(sv('R1')) }),
      row({ action: 'stay.insert', employee_id: 7, field: 'stays.2026-11-11', new_value: J(sv('R')) }),
      row({ action: 'rooms.update', row_key: '805', field: 'room_size', old_value: '4', new_value: '6' }),
    ]);
    const cur: CurrentState = {
      stays: new Map([
        ['7|2026-11-10', { ...sv('R1'), source: 'гараар' as const, planned: 0 as const, updated_at: 't1' }],
        ['7|2026-11-11', { ...sv('D2'), source: 'гараар' as const, planned: 0 as const, updated_at: 't2' }],
      ]),
      rows: new Map([['rooms|805', { room_no: '805', room_size: 6, updated_at: 't3' }]]),
    };
    const c = findConflicts(plan, cur);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ employee_id: 7, date: '2026-11-11', server_value: 'D2 / 805', your_value: null, server_updated_at: 't2' });
    cur.rows.set('rooms|805', { room_no: '805', room_size: 5, updated_at: 't4' });
    expect(findConflicts(plan, cur).map((x) => x.field)).toEqual(['code', 'rooms.room_size']);
  });
});

describe('reports / history helpers', () => {
  it('mainRoom: хамгийн олон, тэнцвэл сүүлийнх', () => {
    expect(
      mainRoom([
        { date: '2026-11-01', room_no: '805', raw_room: null },
        { date: '2026-11-02', room_no: '806', raw_room: null },
        { date: '2026-11-03', room_no: '806', raw_room: null },
        { date: '2026-11-04', room_no: '805', raw_room: null },
      ]),
    ).toEqual({ room_no: '805', raw_room: null });
    expect(mainRoom([{ date: '2026-11-01', room_no: null, raw_room: 'Гэр' }])).toEqual({ room_no: null, raw_room: 'Гэр' });
    expect(mainRoom([])).toEqual({ room_no: null, raw_room: null });
  });

  it('ubRangeUtc: УБ өдөр = UTC-ийн өмнөх 16:00', () => {
    expect(ubRangeUtc('2026-11-01', '2026-11-30')).toEqual({ lo: '2026-10-31T16:00:00.000Z', hi: '2026-11-30T16:00:00.000Z' });
  });
});

describe('dependentConflicts', () => {
  it('үүсгэсэн мөрийн хойших засвар → зөрчил', () => {
    const plan = planUndo([
      row({ action: 'employee.create', employee_id: 4, new_value: '{}' }),
      row({ action: 'shift_codes.insert', row_key: 'X', new_value: '{}' }),
      row({ action: 'stay_codes.insert', row_key: 'R9', new_value: '{}' }),
    ]);
    expect(dependentProbes(plan)).toEqual([{ e: 4 }, { rk: 'X', t: 'shift_codes' }]);
    expect(plan.deleteRows).toEqual([{ table: 'stay_codes', key: 'R9', ids: [plan.done[2]] }]);
    const c = dependentConflicts(plan, [null, { device: 'd', at: 't', action: 'shift_codes.update' }]);
    expect(c).toEqual([
      {
        room_no: 'X',
        field: 'shift_codes.active',
        server_value: 'хойно засагдсан (shift_codes.update)',
        your_value: '0',
        server_updated_at: 't',
        server_device: 'd',
      },
    ]);
  });
});
