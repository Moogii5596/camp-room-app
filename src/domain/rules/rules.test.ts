/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { countDailyCodes, parseAttendanceFile } from '../import';
import { applyOps, isOnsiteCode, monthRange, projectedCode, type DayStay } from '../schedule';
import {
  attendanceRowTotals,
  dailySummary,
  nightOccupancy,
  occupancyLevel,
  overtimeLeaveDay,
  overtimeWindow,
  pairGroups,
  planDrivers,
  planOvertimeDecision,
  skewedRoomWarnings,
  stayTotals,
  suggestRooms,
  type CodeFlags,
  type Occupant,
  type PairedSchedule,
  type SuggestRoom,
} from './index';

// worker/migrations/0002_seed.sql
const FLAGS: CodeFlags[] = [
  { code: 'R', breakfast: 1, lunch: 1, dinner: 1, bed_night: 1 },
  { code: 'R1', breakfast: 0, lunch: 0, dinner: 1, bed_night: 1 },
  { code: 'R2', breakfast: 0, lunch: 1, dinner: 1, bed_night: 1 },
  { code: 'R3', breakfast: 1, lunch: 1, dinner: 1, bed_night: 1 },
  { code: 'D1', breakfast: 1, lunch: 0, dinner: 0, bed_night: 0 },
  { code: 'D2', breakfast: 1, lunch: 1, dinner: 0, bed_night: 0 },
  { code: 'D3', breakfast: 1, lunch: 1, dinner: 1, bed_night: 0 },
];
const SCHEDULES: PairedSchedule[] = [
  { shift_code: 'A', anchor_in_date: '2026-11-04', cycle_days: 28, onsite_days: 14, pair_code: 'D' },
  { shift_code: 'C', anchor_in_date: '2026-11-11', cycle_days: 28, onsite_days: 14, pair_code: 'B' },
  { shift_code: 'D', anchor_in_date: '2026-11-18', cycle_days: 28, onsite_days: 14, pair_code: 'A' },
  { shift_code: 'B', anchor_in_date: '2026-11-25', cycle_days: 28, onsite_days: 14, pair_code: 'C' },
];

describe('хоол, ор хоног (PRD §2.2)', () => {
  it('томъёо: Өглөө = R+R3+D1+D2+D3, Өдөр = R+R2+R3+D2+D3, Орой = R+R1+R2+R3+D3, Ор хоног = R+R1+R2+R3', () => {
    const n: Record<string, number> = { R: 10, R1: 3, R2: 2, R3: 1, D1: 4, D2: 5, D3: 6 };
    const codes = Object.entries(n).flatMap(([c, k]) => Array<string>(k).fill(c));
    const t = stayTotals([...codes, 'X'], FLAGS);
    expect(t.breakfast).toBe(n.R + n.R3 + n.D1 + n.D2 + n.D3);
    expect(t.lunch).toBe(n.R + n.R2 + n.R3 + n.D2 + n.D3);
    expect(t.dinner).toBe(n.R + n.R1 + n.R2 + n.R3 + n.D3);
    expect(t.bed_night).toBe(n.R + n.R1 + n.R2 + n.R3);
    expect(t.by_code).toEqual({ ...n, X: 1 }); // танигдаагүй код зөвхөн by_code-д
  });

  it('dailySummary: хоосон өдөр, ээлжийн тоо, нийт', () => {
    const s = dailySummary(
      [
        { date: '2026-11-01', code: 'R', shift_code: 'A' },
        { date: '2026-11-01', code: 'D1', shift_code: 'A' },
        { date: '2026-11-01', code: 'R1', shift_code: null },
        { date: '2026-11-03', code: 'R3', shift_code: 'C' },
        { date: '2026-11-05', code: 'R', shift_code: 'C' }, // хүрээнээс гадуур
      ],
      FLAGS,
      '2026-11-01',
      '2026-11-03',
    );
    expect(s.days.map((d) => d.date)).toEqual(['2026-11-01', '2026-11-02', '2026-11-03']);
    expect(s.days[0]).toMatchObject({ code_counts: { R: 1, D1: 1, R1: 1 }, shift_counts: { A: 2, Ээлжгүй: 1 }, bed_nights: 2, breakfast: 2, lunch: 1, dinner: 2 });
    expect(s.days[1]).toMatchObject({ code_counts: {}, shift_counts: {}, bed_nights: 0 });
    expect(s.totals).toEqual({ bed_nights: 3, breakfast: 3, lunch: 2, dinner: 3 });
  });

  it('attendanceRowTotals', () => {
    expect(attendanceRowTotals({ '2026-11-04': 'R1', '2026-11-05': 'R', '2026-11-06': 'D1' }, FLAGS)).toEqual({
      code_counts: { R1: 1, R: 1, D1: 1 },
      bed_nights: 2,
      breakfast: 2,
      lunch: 1,
      dinner: 2,
    });
  });

  it('бодит ирцийн файл: мөр бүрийн дүн = өдрийн хураангуйн дүн', () => {
    const res = parseAttendanceFile(readFileSync(resolve(__dirname, '../../../docs/Өрөө бүртгэл.xlsx')));
    const { from, to } = monthRange(res.month!);
    const rowSum = { bed_nights: 0, breakfast: 0, lunch: 0, dinner: 0 };
    for (const r of res.rows) {
      const t = attendanceRowTotals(r.days, FLAGS);
      rowSum.bed_nights += t.bed_nights;
      rowSum.breakfast += t.breakfast;
      rowSum.lunch += t.lunch;
      rowSum.dinner += t.dinner;
    }
    const stays = res.rows.flatMap((r) => Object.entries(r.days).map(([date, code]) => ({ date, code, shift_code: r.shift_code })));
    const summary = dailySummary(stays, FLAGS, from, to);
    expect(summary.days).toHaveLength(30);
    expect(summary.totals).toEqual(rowSum);
    const all = stayTotals(
      stays.map((s) => s.code),
      FLAGS,
    );
    expect(summary.totals).toEqual({ bed_nights: all.bed_night, breakfast: all.breakfast, lunch: all.lunch, dinner: all.dinner });
    // өдрийн кодын тоо = импортын тоолол (Excel-ийн доод мөр)
    const counted = countDailyCodes(res.rows);
    for (const d of summary.days)
      for (const [code, n] of Object.entries(d.code_counts)) expect([d.date, code, n]).toEqual([d.date, code, counted[code]?.[d.date] ?? 0]);
    expect(all.bed_night).toBe(all.by_code.R + all.by_code.R1 + (all.by_code.R2 ?? 0) + (all.by_code.R3 ?? 0));
  });
});

describe('дүүргэлт (PRD §6.2)', () => {
  const occ = (shift: string | null, code: string, n: number, start = 0): Occupant[] =>
    Array.from({ length: n }, (_, i) => ({ employee_id: start + i, shift_code: shift, code }));

  it('хос ээлж', () => {
    const g = pairGroups(SCHEDULES);
    expect(g.get('A')).toBe('A+D');
    expect(g.get('D')).toBe('A+D');
    expect(g.get('B')).toBe('B+C');
    expect(g.has('NEW')).toBe(false);
  });

  it('солих шөнө: маргааш D1-ээр явах хүн тоологдохгүй, ирсэн R1 тоологдоно: 4+4 → 4', () => {
    const leaving = occ('A', 'R', 4).map((o) => ({ ...o, next_code: 'D1' }));
    const n = nightOccupancy([...leaving, ...occ('D', 'R1', 4, 10)]);
    expect(n).toBe(4);
    expect(occupancyLevel({ room_size: 4, under_repair: 0 }, n)).toBe('дүүрсэн');
  });

  it('солих шөнө: ирсэн R1 + сунгасан (OVERTIME, маргааш R) тоологдоно → хэтэрсэн', () => {
    const leaving = occ('B', 'R', 2).map((o) => ({ ...o, next_code: 'D1' }));
    const overtime = occ('B', 'R', 2, 20).map((o) => ({ ...o, next_code: 'R' }));
    const n = nightOccupancy([...leaving, ...overtime, ...occ('C', 'R1', 4, 10)]);
    expect(n).toBe(6);
    expect(occupancyLevel({ room_size: 4, under_repair: 0 }, n)).toBe('хэтэрсэн');
  });

  it('өрөөнд R1 ирэгчгүй ч маргааш D1-ээр явагч тоологдохгүй (шөнө бүр, бүх өрөөнд — хэрэглэгч 2026-12-09 эцсийн)', () => {
    const leaving = occ('N', 'R', 2).map((o) => ({ ...o, next_code: 'D1' }));
    expect(nightOccupancy([...leaving, ...occ('A', 'R', 3, 10)])).toBe(3);
  });

  it('ээлж нь дуусаагүй (N, W, NEW, эрт явагч) D1-ээр явагч ч тоологдохгүй', () => {
    const early = [...occ('N', 'R', 1), ...occ('W', 'R', 1, 1), ...occ('NEW', 'R', 1, 2), ...occ('B', 'R', 1, 3)].map((o) => ({ ...o, next_code: 'D1' }));
    expect(nightOccupancy([...early, ...occ('A', 'R1', 3, 10), ...occ('C', 'R', 2, 20).map((o) => ({ ...o, next_code: 'R' }))])).toBe(5);
  });

  it('хос ээлж хоёулаа (ээлж солих бус шөнө) — ИХ-ийг авахгүй, нийлж тоологдоно', () => {
    expect(nightOccupancy([...occ('A', 'R', 3), ...occ('D', 'R', 2, 10)])).toBe(5);
  });

  it('D-код тоологдохгүй', () => {
    expect(nightOccupancy([...occ('A', 'D1', 3), ...occ('D', 'R', 2, 10)], SCHEDULES, '2026-11-19')).toBe(2);
  });

  it('хазайсан (A+C) нийлж тоологдоно', () => {
    const n = nightOccupancy([...occ('A', 'R', 2), ...occ('C', 'R', 3, 10)], SCHEDULES, '2026-11-18');
    expect(n).toBe(5);
    expect(occupancyLevel({ room_size: 4, under_repair: 0 }, n)).toBe('хэтэрсэн');
  });

  it('хуваариас гадуурх (overtime, NEW, ээлжгүй) нэмэгдэнэ', () => {
    // 11/19: A хуваариар D1 боловч overtime-оор R; D нь R
    const o = [...occ('A', 'R', 1), ...occ('D', 'R', 2, 10), ...occ('NEW', 'R', 1, 20), ...occ(null, 'R2', 1, 30)];
    expect(nightOccupancy(o, SCHEDULES, '2026-11-19')).toBe(5);
  });

  it('түвшин', () => {
    expect(occupancyLevel({ room_size: 4, under_repair: 1 }, 0)).toBe('засвартай');
    expect(occupancyLevel({ room_size: 4, under_repair: false }, 3)).toBe('сул');
  });

  it('бодит ирцийн файл: маргааш D1-ээр явах хүнийг бүх өрөөнд тоолохгүй; хэтэрсэн 11/04 = 9, 11/11 = 10, 11/18 = 3', () => {
    const res = parseAttendanceFile(readFileSync(resolve(__dirname, '../../../docs/Өрөө бүртгэл.xlsx')));
    const next = (date: string) => {
      const d = new Date(`${date}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      return d.toISOString().slice(0, 10);
    };
    const night = (date: string) => {
      const byRoom = new Map<string, Occupant[]>();
      res.rows.forEach((r, i) => {
        const code = r.days[date];
        if (code && r.room_no)
          byRoom.set(r.room_no, [...(byRoom.get(r.room_no) ?? []), { employee_id: i, shift_code: r.shift_code, code, next_code: r.days[next(date)] ?? null }]);
      });
      let sum = 0;
      let onsite = 0;
      let leaving = 0;
      let over = 0;
      for (const [, o] of byRoom) {
        const n = nightOccupancy(o);
        const on = o.filter((x) => isOnsiteCode(x.code));
        const lv = on.filter((x) => x.next_code === 'D1').length;
        expect(n).toBe(on.length - lv);
        sum += n;
        if (n > 4) over++;
        onsite += on.length;
        leaving += lv;
      }
      return { sum, onsite, leaving, over, rooms: byRoom };
    };
    // 11/4 (A ирэх, D маргааш явах): хонож буй 434-өөс маргааш D1-ээр явах хүн хасагдана
    const n04 = night('2026-11-04');
    expect(n04.onsite).toBe(434);
    expect(n04.sum).toBe(n04.onsite - n04.leaving);
    expect(n04.leaving).toBe(146); // бүх өрөөнд (хэрэглэгч 2026-12-09, эцсийн)
    expect(n04.over).toBe(9);
    expect(n04.rooms.get('706') && nightOccupancy(n04.rooms.get('706')!)).toBe(6);
    expect(night('2026-11-11').over).toBe(10);
    expect(night('2026-11-18').over).toBe(3);
  });

  it('хазайсан өрөөний анхааруулга', () => {
    const w = skewedRoomWarnings(
      [{ room_no: '101' }, { room_no: '102' }, { room_no: '103' }],
      new Map([
        ['101', new Set(['A', 'D', 'NEW'])],
        ['102', new Set(['A', 'C'])],
      ]),
      SCHEDULES,
    );
    expect(w).toHaveLength(1);
    expect(w[0]).toContain('102');
  });
});

describe('өрөө санал болгох (PRD §6.2)', () => {
  const room = (room_no: string, p: Partial<SuggestRoom> = {}): SuggestRoom => ({
    room_no,
    block_no: Number(room_no[0]),
    room_size: 4,
    allowed_shifts: null,
    occupant_kind: 'үндсэн',
    is_new_hire_room: 0,
    under_repair: 0,
    active: 1,
    ...p,
  });
  const rooms = [
    room('101'),
    room('102', { under_repair: 1 }),
    room('103'),
    room('104'),
    room('105', { allowed_shifts: 'B,C' }),
    room('106', { occupant_kind: 'туслан' }),
    room('107', { active: 0 }),
    room('824', { is_new_hire_room: 1 }),
    room('826', { is_new_hire_room: 1 }),
  ];
  let id = 0;
  const hold = (room_no: string, shift: string | null, n: number) =>
    Array.from({ length: n }, () => ({ employee_id: ++id, shift_code: shift, room_no }));
  const assignments = [
    ...hold('101', 'A', 2),
    ...hold('101', 'D', 4), // хос: A-д 2 сул
    ...hold('103', 'A', 4), // A-д дүүрсэн
    ...hold('104', 'C', 1), // өөр бүлэг
    ...hold('824', 'NEW', 4),
    ...hold('826', 'NEW', 1),
  ];
  const base = { date: '2026-11-18', schedules: SCHEDULES, shiftKinds: { W: 'туслан' as const }, rooms, assignments };

  it('үндсэн ажилтан: засвартай, дүүрсэн, шинэ ажилтны, хос бусыг оруулахгүй; бүлгийнхээ өрөө эхэнд', () => {
    const r = suggestRooms({ ...base, shift_code: 'A', new_hire: false });
    expect(r.map((x) => x.room_no)).toEqual(['101']);
    expect(r[0]).toEqual({ room_no: '101', free_beds: 2, block_no: '1' });
    const c = suggestRooms({ ...base, shift_code: 'C', new_hire: false });
    expect(c.map((x) => [x.room_no, x.free_beds])).toEqual([
      ['104', 3],
      ['105', 4],
    ]);
  });

  it('шинэ ажилтан → зөвхөн шинэ ажилтны сул өрөө', () => {
    expect(suggestRooms({ ...base, shift_code: 'NEW', new_hire: true })).toEqual([{ room_no: '826', free_beds: 3, block_no: '8' }]);
  });

  it('night: хуваариас гадуурх (overtime) хонож буй хүн ор эзэлнэ', () => {
    // 101: эзэмшигч A 2 + D 4 → A-д 2 сул (эзэмшигчээр); 11/19-нд A хуваариар D1 боловч 2 A overtime-оор R
    const night = [
      ...Array.from({ length: 2 }, (_, i) => ({ room_no: '101', employee_id: 900 + i, shift_code: 'A', code: 'R' })),
      ...Array.from({ length: 1 }, (_, i) => ({ room_no: '101', employee_id: 910 + i, shift_code: 'D', code: 'R' })),
    ];
    const without = suggestRooms({ ...base, date: '2026-11-19', shift_code: 'A', new_hire: false });
    expect(without[0]).toMatchObject({ room_no: '101', free_beds: 2 });
    // тэр шөнө: D 1 (хуваариар) + A 2 (хуваариас гадуур) = 3 → 1 сул
    const withNight = suggestRooms({ ...base, date: '2026-11-19', shift_code: 'A', new_hire: false, night });
    expect(withNight[0]).toMatchObject({ room_no: '101', free_beds: 1 });
  });

  it('хуваарьгүй хүсэгч: хос ээлжийн эзэмшигчийг нэмэхгүй (ИХ-ийг авна)', () => {
    const r2 = [room('201'), room('202')];
    let k = 500;
    const a = (room_no: string, shift: string | null, n: number) =>
      Array.from({ length: n }, () => ({ employee_id: ++k, shift_code: shift, room_no }));
    const res = suggestRooms({
      ...base,
      rooms: r2,
      assignments: [...a('201', 'A', 2), ...a('201', 'D', 3), ...a('202', 'A', 1), ...a('202', 'C', 1), ...a('202', 'N', 1)],
      shift_code: 'N',
      new_hire: false,
    });
    // 201: 4 − max(2,3) = 1; 202: 4 − (A 1 + C 1 өөр бүлэг) − N 1 = 1
    expect(res.map((x) => [x.room_no, x.free_beds])).toEqual([
      ['201', 1],
      ['202', 1],
    ]);
  });

  it('туслан → occupant_kind таарах', () => {
    expect(suggestRooms({ ...base, shift_code: 'W', new_hire: false }).map((x) => x.room_no)).toEqual(['106']);
  });
});

describe('overtime', () => {
  it('11/12-оос: 11/18 хүртэл R, 11/19 D1', () => {
    expect(overtimeWindow(SCHEDULES, '2026-11-12')).toEqual({ until: '2026-11-18', leave: '2026-11-19' });
    expect(overtimeWindow([], '2026-11-12')).toBeNull();
  });

  const st = (date: string, code: string, source: DayStay['source'] = 'импорт', planned: 0 | 1 = 0): DayStay => ({
    date,
    code,
    source,
    planned,
    room_no: '101',
    raw_room: null,
  });

  it('сунгах: R + төлөвлөсөн D1', () => {
    const stays = [st('2026-11-11', 'R'), st('2026-11-12', 'D1')];
    const plan = planOvertimeDecision(stays, { decision: 'extend', date: '2026-11-12', schedules: SCHEDULES, source: 'гараар' });
    const after = applyOps(stays, plan.ops);
    expect(after.map((s) => [s.date, s.code])).toEqual([
      ['2026-11-11', 'R'],
      ['2026-11-12', 'R'],
      ['2026-11-13', 'R'],
      ['2026-11-14', 'R'],
      ['2026-11-15', 'R'],
      ['2026-11-16', 'R'],
      ['2026-11-17', 'R'],
      ['2026-11-18', 'R'],
      ['2026-11-19', 'D1'],
    ]);
    expect(after[1].source).toBe('гараар');
    expect(after.at(-1)).toMatchObject({ source: 'автомат', planned: 1, room_no: '101' });
  });

  it('сунгах: until-ийг заасан бол маргааш нь D1', () => {
    const plan = planOvertimeDecision([st('2026-11-11', 'R')], {
      decision: 'extend',
      date: '2026-11-12',
      until: '2026-11-13',
      schedules: SCHEDULES,
      source: 'гараар',
    });
    expect(plan.ops.map((o) => [o.date, o.kind === 'delete' ? null : o.after.code])).toEqual([
      ['2026-11-12', 'R'],
      ['2026-11-13', 'R'],
      ['2026-11-14', 'D1'],
    ]);
  });

  describe('буух: явах огноо (A04-4)', () => {
    const base = [st('2026-12-08', 'R'), st('2026-12-09', 'R'), st('2026-12-10', 'D1', 'автомат', 1)];
    const leave = (stays: DayStay[], date: string) =>
      applyOps(stays, planOvertimeDecision(stays, { decision: 'leave', date, today: '2026-12-09', schedules: SCHEDULES, source: 'ээлж солилцоо' }).ops);
    const codes = (xs: DayStay[]) => xs.map((s) => [s.date, s.code]);

    it('R-ийн дарааллаас хойш: завсарт R (төлөвлөсөн D1 → R), date-д D1', () => {
      const after = leave(base, '2026-12-12');
      expect(codes(after)).toEqual([
        ['2026-12-08', 'R'],
        ['2026-12-09', 'R'],
        ['2026-12-10', 'R'],
        ['2026-12-11', 'R'],
        ['2026-12-12', 'D1'],
      ]);
      expect(after[2]).toMatchObject({ source: 'автомат', planned: 1, room_no: '101' });
      expect(after[4]).toMatchObject({ source: 'ээлж солилцоо', room_no: '101' });
    });
    it('завсарт гараар зассан өдрийг дарахгүй', () => {
      const stays = [...base, st('2026-12-11', 'D2', 'гараар')];
      const plan = planOvertimeDecision(stays, { decision: 'leave', date: '2026-12-13', today: '2026-12-09', schedules: SCHEDULES, source: 'ээлж солилцоо' });
      expect(plan.skipped.map((s) => s.date)).toContain('2026-12-11');
      expect(codes(applyOps(stays, plan.ops)).find(([d]) => d === '2026-12-11')).toEqual(['2026-12-11', 'D2']);
    });
    it('маргааш: зөвхөн D1, хойших R/төлөвлөсөн D1 хасагдана', () => {
      const stays = [...base.slice(0, 2), st('2026-12-10', 'R', 'автомат', 1), st('2026-12-11', 'D1', 'автомат', 1)];
      expect(codes(leave(stays, '2026-12-10'))).toEqual([
        ['2026-12-08', 'R'],
        ['2026-12-09', 'R'],
        ['2026-12-10', 'D1'],
      ]);
    });
    it('өнгөрсөн өдөр: тэр өдөр D1, хойших автомат R хасагдана, импортын R үлдэнэ', () => {
      const stays = [st('2026-12-07', 'R'), st('2026-12-08', 'R', 'автомат', 1), st('2026-12-09', 'R', 'автомат', 1), st('2026-12-10', 'D1', 'автомат', 1)];
      expect(codes(leave(stays, '2026-12-08'))).toEqual([
        ['2026-12-07', 'R'],
        ['2026-12-08', 'D1'],
      ]);
    });
  });

  it('Лхагва (ээлж солих өдөр) шийдвэр: +7 хоног', () => {
    expect(overtimeWindow(SCHEDULES, '2026-11-18')).toEqual({ until: '2026-11-25', leave: '2026-11-26' });
    const stays = [st('2026-11-17', 'R'), st('2026-11-18', 'R')];
    const after = applyOps(stays, planOvertimeDecision(stays, { decision: 'extend', date: '2026-11-18', schedules: SCHEDULES, source: 'гараар' }).ops);
    expect(after.at(-2)).toMatchObject({ date: '2026-11-25', code: 'R' });
    expect(after.at(-1)).toMatchObject({ date: '2026-11-26', code: 'D1', planned: 1 });
  });

  it('room_no: null өрөөг арчихгүй (өмнөх өрөө), өрөө өгвөл тэр өрөө', () => {
    const stays = [st('2026-11-11', 'R')];
    const kept = applyOps(stays, planOvertimeDecision(stays, { decision: 'extend', date: '2026-11-12', schedules: SCHEDULES, source: 'гараар', room_no: null }).ops);
    expect(kept.every((x) => x.room_no === '101')).toBe(true);
    const left = applyOps(stays, planOvertimeDecision(stays, { decision: 'leave', date: '2026-11-12', schedules: SCHEDULES, source: 'гараар', room_no: null }).ops);
    expect(left.at(-1)).toMatchObject({ code: 'D1', room_no: '101' });
    const moved = applyOps(stays, planOvertimeDecision(stays, { decision: 'extend', date: '2026-11-12', schedules: SCHEDULES, source: 'гараар', room_no: '205' }).ops);
    expect(moved.filter((x) => x.date >= '2026-11-12').every((x) => x.room_no === '205')).toBe(true);
  });

  it('буух: тэр өдөр D1, хойших R хасагдана', () => {
    const stays = [st('2026-11-18', 'R'), st('2026-11-19', 'R', 'автомат', 1), st('2026-11-20', 'D1', 'автомат', 1)];
    const after = applyOps(stays, planOvertimeDecision(stays, { decision: 'leave', date: '2026-11-19', schedules: SCHEDULES, source: 'гараар' }).ops);
    expect(after.map((s) => [s.date, s.code])).toEqual([
      ['2026-11-18', 'R'],
      ['2026-11-19', 'D1'],
    ]);
  });
});

describe('жолооч (PRD §3)', () => {
  const driverTypes = [
    { code: 'UB', label: 'УБ жолооч', room_no: '912', name_base: 'УБ жолооч', active: 1 as const },
    { code: 'BH', label: 'Баянхонгор жолооч', room_no: '913', name_base: 'Баянхонгор жолооч', active: 1 as const },
    { code: 'X', label: 'Идэвхгүй', room_no: '914', name_base: 'X', active: 0 as const },
  ];
  it('R1 / маргааш D1, байгаа нэрийг дахин ашиглана', () => {
    const p = planDrivers({
      date: '2026-11-18',
      driverTypes,
      counts: [
        { code: 'UB', count: 2 },
        { code: 'BH', count: 0 },
        { code: 'X', count: 3 },
      ],
      existing: [{ id: 7, name: 'УБ жолооч 1', surname: null, shift_code: 'BUS', active: 0 }],
      stays: [],
      busShiftCode: 'BUS',
    });
    expect(p.reactivate_ids).toEqual([7]);
    expect(p.new_employees).toHaveLength(1);
    expect(p.new_employees[0]).toMatchObject({ key: 'UB:2', employee: { name: 'УБ жолооч 2', shift_code: 'BUS', active: 1 } });
    expect(p.per_employee.map((e) => e.ref)).toEqual([
      { employee_id: 7, new_key: null },
      { employee_id: null, new_key: 'UB:2' },
    ]);
    for (const e of p.per_employee) {
      expect(e.plan.ops.map((o) => (o.kind === 'delete' ? null : [o.date, o.after.code, o.after.room_no, o.after.source]))).toEqual([
        ['2026-11-18', 'R1', '912', 'ээлж солилцоо'],
        ['2026-11-19', 'D1', '912', 'ээлж солилцоо'],
      ]);
    }
  });

  it('ижил өдөр дахин ажиллуулахад өөрчлөлтгүй; ижил нэртэй энгийн ажилтныг ашиглахгүй', () => {
    const day = (date: string, code: string): DayStay => ({ date, code, source: 'ээлж солилцоо', planned: 0, room_no: '912', raw_room: null });
    const p = planDrivers({
      date: '2026-11-18',
      driverTypes,
      counts: [{ code: 'UB', count: 2 }],
      existing: [
        { id: 3, name: 'УБ жолооч 1', surname: null, shift_code: 'BUS', active: 1 },
        { id: 4, name: 'УБ жолооч 2', surname: null, shift_code: 'A', active: 1 },
      ],
      stays: [
        { employee_id: 3, ...day('2026-11-18', 'R1') },
        { employee_id: 3, ...day('2026-11-19', 'D1') },
      ],
      busShiftCode: 'BUS',
    });
    expect(p.per_employee[0]).toEqual({ ref: { employee_id: 3, new_key: null }, plan: { ops: [], skipped: [] } });
    expect(p.per_employee[1].ref).toEqual({ employee_id: null, new_key: 'UB:2' });
    expect(p.new_employees.map((e) => e.employee.name)).toEqual(['УБ жолооч 2']);
    expect(p.reactivate_ids).toEqual([]);
  });
});

describe('overtime: буух өдөр', () => {
  const s = (date: string, code: string, source: DayStay['source'] = 'автомат', planned: 0 | 1 = 1): DayStay => ({
    date,
    code,
    source,
    planned,
    room_no: '101',
    raw_room: null,
  });
  it('төлөвлөсөн D1 хадгална, байхгүй бол маргааш', () => {
    const stays = [s('2026-11-12', 'R', 'ээлж солилцоо', 0), s('2026-11-13', 'R'), s('2026-11-14', 'R'), s('2026-11-15', 'D1')];
    expect(overtimeLeaveDay(stays, '2026-11-13')).toBe('2026-11-15');
    expect(overtimeLeaveDay(stays.slice(0, 3), '2026-11-13')).toBe('2026-11-14');
    expect(overtimeLeaveDay([], '2026-11-13')).toBe('2026-11-14');
    const after = applyOps(stays, planOvertimeDecision(stays, { decision: 'leave', date: '2026-11-15', schedules: SCHEDULES, source: 'ээлж солилцоо' }).ops);
    expect(after.at(-1)).toMatchObject({ date: '2026-11-15', code: 'D1', source: 'ээлж солилцоо' });
    expect(after).toHaveLength(4);
  });
});

describe('жолооч: ирцийн нэртэй дахин ашиглах, тоо багасгах', () => {
  const driverTypes = [{ code: 'UB', label: 'УБ жолооч', room_no: '912', name_base: 'УБ жолооч', active: 1 as const }];
  const day = (employee_id: number, date: string, code: string, source: DayStay['source'] = 'ээлж солилцоо') => ({
    employee_id,
    date,
    code,
    source,
    planned: 0 as const,
    room_no: '912',
    raw_room: null,
  });
  const existing = [
    { id: 11, name: 'Автобус 2', surname: null, shift_code: 'BUS', active: 1 as const },
    { id: 10, name: 'Автобус 1', surname: null, shift_code: 'BUS', active: 1 as const },
    { id: 12, name: 'Автобус 3', surname: null, shift_code: 'BUS', active: 1 as const },
  ];
  it('сүүлийн өрөө = төрлийн өрөө бол нэрээр эрэмбэлж ашиглана', () => {
    const p = planDrivers({
      date: '2026-11-11',
      driverTypes,
      counts: [{ code: 'UB', count: 2 }],
      existing,
      stays: [day(10, '2026-11-04', 'R1', 'импорт'), day(11, '2026-11-04', 'R1', 'импорт')],
      busShiftCode: 'BUS',
    });
    expect(p.new_employees).toEqual([]);
    expect(p.per_employee.map((e) => e.ref.employee_id)).toEqual([10, 11]);
    expect(p.removals).toEqual([]);
  });
  it('тоо багассан: илүү жолоочийн R1/D1-ийг устгана (гараар зассаныг биш)', () => {
    const stays = [10, 11, 12].flatMap((id) => [day(id, '2026-11-11', 'R1'), day(id, '2026-11-12', 'D1')]);
    stays[5] = day(12, '2026-11-12', 'D1', 'гараар');
    const p = planDrivers({ date: '2026-11-11', driverTypes, counts: [{ code: 'UB', count: 1 }], existing, stays, busShiftCode: 'BUS' });
    expect(p.per_employee).toEqual([{ ref: { employee_id: 10, new_key: null }, plan: { ops: [], skipped: [] } }]);
    expect(p.removals.map((r) => [r.employee_id, r.plan.ops.map((o) => [o.kind, o.date])])).toEqual([
      [11, [['delete', '2026-11-11'], ['delete', '2026-11-12']]],
    ]);
  });
});
