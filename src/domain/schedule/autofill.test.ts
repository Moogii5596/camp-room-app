import { describe, expect, it } from 'vitest';
import {
  StayPlanner,
  applyOps,
  planArrival,
  planDeparture,
  planExtension,
  planRecompute,
  planToChangeLog,
  type DayStay,
} from './autofill';
import { scheduleMismatches } from './check';
import { eachDay } from './dates';
import type { ShiftSchedule } from './cycle';

const A: ShiftSchedule = { shift_code: 'A', anchor_in_date: '2026-11-04', cycle_days: 28, onsite_days: 14 };
const B: ShiftSchedule = { shift_code: 'B', anchor_in_date: '2026-11-25', cycle_days: 28, onsite_days: 14 };

const stay = (date: string, code: string, source: DayStay['source'] = 'импорт', room_no: string | null = '101', planned: 0 | 1 = 0): DayStay => ({
  date,
  code,
  source,
  planned,
  room_no,
  raw_room: null,
});
const codes = (rows: DayStay[]) => Object.fromEntries(rows.map((r) => [r.date, r.code]));

describe('arrival (дүрэм 1, 2)', () => {
  it('ээлжийн ирэлт: R1 + 14 өдөр R (planned, автомат), D1 бичихгүй', () => {
    const plan = planArrival([], { date: '2026-11-04', code: 'R1', source: 'ээлж солилцоо', room_no: '102' }, A);
    expect(plan.skipped).toEqual([]);
    const after = applyOps([], plan.ops);
    expect(after).toHaveLength(15);
    expect(after[0]).toMatchObject({ date: '2026-11-04', code: 'R1', source: 'ээлж солилцоо', planned: 0, room_no: '102' });
    expect(after.at(-1)).toMatchObject({ date: '2026-11-18', code: 'R', source: 'автомат', planned: 1, room_no: '102' });
    expect(scheduleMismatches(new Map(after.map((s) => [s.date, s.code])), A, '2026-11-01', '2026-11-18')).toEqual([]);
  });

  it('ээлжийн бусаар: B 12/02-нд ирвэл 12/09 хүртэл R, 12/10-нд явна', () => {
    const after = applyOps([], planArrival([], { date: '2026-12-02', code: 'R3', source: 'гараар', room_no: '301' }, B).ops);
    expect(after.map((s) => s.date)).toEqual(eachDay('2026-12-02', '2026-12-09'));
    expect(after[0].code).toBe('R3');
  });

  it('өрөөг өгөөгүй бол өмнөх өдрийн өрөөг авна', () => {
    const plan = planArrival([stay('2026-11-01', 'D1', 'импорт', '205')], { date: '2026-11-04', code: 'R1', source: 'гараар' }, A);
    expect(applyOps([], plan.ops).every((s) => s.room_no === '205')).toBe(true);
  });

  it('хуваарьгүй (N, NEW): зөвхөн ирэх өдөр, эсвэл until хүртэл', () => {
    expect(planArrival([], { date: '2026-11-04', code: 'R2', source: 'гараар' }, null).ops).toHaveLength(1);
    expect(planArrival([], { date: '2026-11-04', code: 'R2', source: 'гараар', until: '2026-11-06' }, null).ops).toHaveLength(3);
  });

  it('гараар зассан өдрийг дарахгүй, бүртгэгдсэн явалт дээр зогсоно', () => {
    const existing = [stay('2026-11-07', 'R2', 'гараар'), stay('2026-11-10', 'D2', 'импорт')];
    const plan = planArrival(existing, { date: '2026-11-04', code: 'R1', source: 'ээлж солилцоо' }, A);
    const after = codes(applyOps(existing, plan.ops));
    expect(after['2026-11-07']).toBe('R2');
    expect(after['2026-11-09']).toBe('R');
    expect(after['2026-11-10']).toBe('D2');
    expect(after['2026-11-11']).toBeUndefined();
    expect(plan.skipped).toEqual([expect.objectContaining({ date: '2026-11-07', reason: 'manual', wanted: 'R' })]);
  });

  it('автомат ирэлт гараар бичсэн ирэх өдрийг дарахгүй', () => {
    const existing = [stay('2026-11-04', 'R3', 'гараар')];
    const plan = planArrival(existing, { date: '2026-11-04', code: 'R1', source: 'ээлж солилцоо' }, A);
    expect(plan.ops).toEqual([]);
    expect(plan.skipped[0]).toMatchObject({ date: '2026-11-04', wanted: 'R1' });
  });

  it('аль хэдийн байгаа импортын R-ийг дахин бичихгүй (op үүсэхгүй)', () => {
    const existing = eachDay('2026-11-05', '2026-11-18').map((d) => stay(d, 'R'));
    const plan = planArrival(existing, { date: '2026-11-04', code: 'R1', source: 'импорт', room_no: '101' }, A);
    expect(plan.ops).toEqual([{ kind: 'insert', date: '2026-11-04', after: expect.objectContaining({ code: 'R1' }) }]);
  });
});

describe('departure (дүрэм 3)', () => {
  const stint = () => applyOps([], planArrival([], { date: '2026-11-04', code: 'R1', source: 'ээлж солилцоо', room_no: '102' }, A).ops);

  it('явах өдөр R-ийг D-ээр солиж, хойших урьдчилсан R-ийг устгана', () => {
    const before = stint();
    const plan = planDeparture(before, { date: '2026-11-12', code: 'D2', source: 'гараар' });
    expect(plan.ops[0]).toMatchObject({ kind: 'update', date: '2026-11-12', after: { code: 'D2', source: 'гараар', room_no: '102' } });
    expect(plan.ops.filter((o) => o.kind === 'delete').map((o) => o.date)).toEqual(eachDay('2026-11-13', '2026-11-18'));
    expect(Object.keys(codes(applyOps(before, plan.ops))).at(-1)).toBe('2026-11-12');
  });

  it('гараар зассан өдрийг алгасаад цаашхи автомат R-ийг хасна, дараагийн мөчлөгийг хөндөхгүй', () => {
    const before = [...stint(), stay('2026-11-15', 'R', 'гараар'), stay('2026-12-02', 'R1', 'импорт')];
    const plan = planDeparture(before, { date: '2026-11-12', code: 'D1', source: 'ээлж солилцоо' });
    const after = codes(applyOps(before, plan.ops));
    expect(after['2026-11-14']).toBeUndefined();
    expect(after['2026-11-15']).toBe('R');
    expect(after['2026-11-16']).toBeUndefined();
    expect(after['2026-11-17']).toBeUndefined();
    expect(after['2026-12-02']).toBe('R1');
    expect(plan.skipped).toEqual([expect.objectContaining({ date: '2026-11-15', wanted: null })]);
  });

  it('гараар зассан R-ийн дараах автомат R ба төлөвлөсөн D1-ийг хасна; хоосон өдөрт зогсоно', () => {
    const before = [
      stay('2026-11-10', 'R'),
      stay('2026-11-11', 'R', 'гараар'),
      stay('2026-11-12', 'R', 'автомат', '101', 1),
      stay('2026-11-13', 'R', 'гараар'),
      stay('2026-11-14', 'R', 'автомат', '101', 1),
      stay('2026-11-15', 'D1', 'автомат', '101', 1),
      stay('2026-11-17', 'R', 'автомат', '101', 1),
    ];
    const plan = planDeparture(before, { date: '2026-11-10', code: 'D1', source: 'гараар' });
    expect(codes(applyOps(before, plan.ops))).toEqual({
      '2026-11-10': 'D1',
      '2026-11-11': 'R',
      '2026-11-13': 'R',
      '2026-11-17': 'R',
    });
    expect(plan.skipped.map((x) => [x.date, x.wanted])).toEqual([
      ['2026-11-11', null],
      ['2026-11-13', null],
    ]);
  });

  it('төлөвлөсөн хуучин явалтыг (planned D1) устгана', () => {
    const before = [stay('2026-11-10', 'R'), stay('2026-11-11', 'R'), stay('2026-11-12', 'D1', 'импорт', '101', 1)];
    const after = codes(applyOps(before, planDeparture(before, { date: '2026-11-10', code: 'D3', source: 'гараар' }).ops));
    expect(after).toEqual({ '2026-11-10': 'D3' });
  });

  it('автомат явалт гараар зассан явах өдрийг дарахгүй', () => {
    const before = [stay('2026-11-12', 'R', 'гараар'), stay('2026-11-13', 'R')];
    const plan = planDeparture(before, { date: '2026-11-12', code: 'D1', source: 'ээлж солилцоо' });
    expect(plan.ops).toEqual([]);
    expect(plan.skipped).toHaveLength(1);
  });
});

describe('overtime / extension', () => {
  it('явах өдрийн D1-ийг R болгож дараагийн Лхагва хүртэл сунгана', () => {
    const before = [stay('2026-11-11', 'R'), stay('2026-11-12', 'D1', 'ээлж солилцоо')];
    const plan = planExtension(before, { from: '2026-11-12', until: '2026-11-18', source: 'ээлж солилцоо' });
    const after = applyOps(before, plan.ops);
    expect(after.map((s) => s.code)).toEqual(Array(8).fill('R'));
    expect(after.find((s) => s.date === '2026-11-12')).toMatchObject({ source: 'ээлж солилцоо', planned: 0 });
    expect(after.at(-1)).toMatchObject({ source: 'автомат', planned: 1 });
  });

  it('гараар бичсэн явалтыг сунгалт дарахгүй', () => {
    const before = [stay('2026-11-14', 'D2', 'гараар')];
    const plan = planExtension(before, { from: '2026-11-12', until: '2026-11-18', source: 'ээлж солилцоо' });
    expect(Object.keys(codes(applyOps(before, plan.ops)))).toEqual(['2026-11-12', '2026-11-13', '2026-11-14']);
    expect(plan.skipped).toHaveLength(1);
  });
});

describe('recompute (тохиргоо өөрчлөгдөхөд зөвхөн ирээдүй)', () => {
  it('A-ийн onsite 14 → 10: өнөөдрөөс хойших автомат R-ийг тайрна, өнгөрсөн, гараарыг хөндөхгүй', () => {
    const before = [
      ...applyOps([], planArrival([], { date: '2026-11-04', code: 'R1', source: 'ээлж солилцоо' }, A).ops),
      stay('2026-11-16', 'R', 'гараар'),
    ];
    const plan = planRecompute(before, { ...A, onsite_days: 10 }, '2026-11-08');
    const after = codes(applyOps(before, plan.ops));
    expect(after['2026-11-08']).toBe('R');
    expect(after['2026-11-14']).toBe('R');
    expect(after['2026-11-15']).toBeUndefined();
    expect(after['2026-11-16']).toBe('R');
    expect(after['2026-11-17']).toBeUndefined();
    expect(plan.ops.every((o) => o.kind === 'delete' && o.date > '2026-11-08')).toBe(true);
  });

  it('уртасгавал нэмж бөглөнө; ирээдүйн гараар ирэлтийг шинэ хуваариар', () => {
    const before = [stay('2026-11-04', 'R1'), stay('2026-11-05', 'R', 'автомат', '101', 1), stay('2026-12-02', 'R1', 'гараар')];
    const plan = planRecompute(before, { ...A, onsite_days: 3 }, '2026-11-05');
    const after = codes(applyOps(before, plan.ops));
    expect(Object.keys(after)).toEqual(['2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
  });

  it('хуваарийн гадуурх сунгалт (overtime) хэвээр — дараагийн ээлжийн явалт хүртэл сунгахгүй', () => {
    let before = applyOps([], planArrival([], { date: '2026-11-04', code: 'R1', source: 'ээлж солилцоо' }, A).ops);
    before = applyOps(before, planExtension(before, { from: '2026-11-19', until: '2026-11-25', source: 'ээлж солилцоо' }).ops);
    expect(Object.keys(codes(before)).at(-1)).toBe('2026-11-25');
    expect(planRecompute(before, A, '2026-11-20').ops).toEqual([]);
    expect(planRecompute(before, A, '2026-11-19').ops).toEqual([]);
  });

  it('өөрчлөлтгүй бол op үүсэхгүй', () => {
    const before = applyOps([], planArrival([], { date: '2026-11-04', code: 'R1', source: 'ээлж солилцоо' }, A).ops);
    expect(planRecompute(before, A, '2026-11-08').ops).toEqual([]);
  });
});

describe('composition & change_log', () => {
  it('ирэх → явах нэг төлөвлөгчөөр; change_log мөр бүрт', () => {
    const plan = new StayPlanner([])
      .arrive({ date: '2026-11-04', code: 'R1', source: 'гараар', room_no: '102', departure: '2026-11-19' })
      .depart({ date: '2026-11-07', code: 'D2', source: 'гараар' })
      .result();
    expect(plan.ops.map((o) => [o.date, o.kind])).toEqual([
      ['2026-11-04', 'insert'],
      ['2026-11-05', 'insert'],
      ['2026-11-06', 'insert'],
      ['2026-11-07', 'insert'],
    ]);
    const log = planToChangeLog(7, plan.ops, { device: 'Ресепшн', source: 'app' });
    expect(log).toHaveLength(4);
    expect(log[3]).toMatchObject({ action: 'stay.insert', employee_id: 7, field: 'stays.2026-11-07', old_value: null, import_id: null });
    expect(JSON.parse(log[3].new_value!)).toEqual({ code: 'D2', room_no: '102', source: 'гараар' });
  });
});

describe('force / planned (ээлж солилцооны «дарах» шийдвэр, overtime-ийн төлөвлөсөн D1)', () => {
  it('force=true бол гараар зассан өдрийг ч өөрчилнө; planned=1 явалт', () => {
    const stays = [stay('2026-11-13', 'R1', 'гараар'), stay('2026-11-14', 'R', 'гараар')];
    const kept = planArrival(stays, { date: '2026-11-12', code: 'R1', source: 'ээлж солилцоо' }, A);
    expect(kept.skipped.map((s) => s.date)).toEqual(['2026-11-13']);
    const forced = planArrival(stays, { date: '2026-11-12', code: 'R1', source: 'ээлж солилцоо', force: true }, A);
    expect(forced.skipped).toEqual([]);
    expect(forced.ops.find((o) => o.date === '2026-11-13')).toMatchObject({ kind: 'update', after: { code: 'R', source: 'автомат' } });
    const dep = planDeparture([stay('2026-11-19', 'R'), stay('2026-11-20', 'R', 'гараар')], {
      date: '2026-11-19', code: 'D1', source: 'автомат', planned: 1, force: true,
    });
    expect(dep.ops.map((o) => `${o.kind}:${o.date}`)).toEqual(['update:2026-11-19', 'delete:2026-11-20']);
    expect(dep.ops[0]).toMatchObject({ after: { code: 'D1', planned: 1 } });
  });
});
