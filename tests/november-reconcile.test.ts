// A09-1: November real data reconciled against what Excel itself computed (AGENTS §3).
// Public domain APIs only (src/domain/import, schedule, shiftchange, rules); seed values from worker/migrations/0002_seed.sql.
// Already covered elsewhere — not repeated here:
//   src/domain/import/attendance.test.ts  — countDailyCodes == the parser's own footer_totals (§2.3 counts, IDs)
//   src/domain/schedule/realdata.test.ts  — PRD §3 128/126/113/101, schedule projection, ShiftChange replay 11/01–11/18
//                                           (580 of 585 A–D rows exact, 5 known manual edits)
//   src/domain/rules/rules.test.ts         — formula unit cases; file-wide row sums == daily sums; 11/04 & 11/11 occupancy (R1-room D1 rule)
import { describe, expect, it } from 'vitest';
import { empCodeKey } from '../src/domain/import';
import {
  addDays, AUTO, departureForArrival, eachDay, isArrivalCode, isDepartureCode, isOnsiteCode, nextChangeDay, shiftsDepartingOn, StayPlanner,
  type ShiftSchedule,
} from '../src/domain/schedule';
import {
  attendanceRowTotals, dailySummary, pairGroups, skewedRoomWarnings, type Occupant, type PairedSchedule,
} from '../src/domain/rules';
import { attendanceBytes, countByDay, DATES, get, iso, LAST_DAY, MONTH, november, sumCode, type CodeByDate } from './fixtures/november';
import type {
  AttendanceReportResponse, EmployeeDto, GetStaysResponse, ImportCommitResponse, ImportDryRunResponse, ImportResolution, ListEmployeesResponse,
} from '../src/domain/types/api';
import { importPipeline, rulesAdapter } from './fixtures/pipelines';
import { seedRooms } from './fixtures/seed';

const fx = november();
const { parsed, excel, stayCodes } = fx;
const counted = countByDay(parsed.rows);
const FOOTER_CODES = ['R', 'R2', 'R1', 'D3', 'D2', 'D1'];

describe('a. import totals == Excel bottom rows (622–628, cached COUNTIF values)', () => {
  it('bottom rows found where PRD §2.1 says (622–628), month from sheet name', () => {
    expect(parsed.month).toBe(MONTH);
    expect(excel.rowOf).toEqual({ R: 622, R2: 623, R1: 624, D3: 625, D2: 626, D1: 627, TOTAL: 628 });
    expect(Object.keys(excel.perDay.R)).toEqual(DATES); // 30 days; the «31» column is ignored for November
  });

  it('no parsed day code outside the seed stay_codes; R3 (PRD addition) unused in November', () => {
    const seen = new Set(Object.keys(counted));
    expect([...seen].filter((c) => !stayCodes.some((s) => s.code === c))).toEqual([]);
    expect(parsed.issues.filter((i) => i.field === 'day')).toEqual([]);
    expect(sumCode(counted, 'R3')).toBe(0);
  });

  it('for each day 1–30 and each code: parsed count == Excel per-day count (0 diff)', () => {
    const diff: string[] = [];
    for (const code of FOOTER_CODES) {
      for (const date of DATES) {
        if (get(counted, code, date) !== excel.perDay[code][date]) diff.push(`${code} ${date}: ${get(counted, code, date)} ≠ ${excel.perDay[code][date]}`);
      }
    }
    expect(diff).toEqual([]);
  });

  it('TOTAL row (SUM of 622–627) == all parsed codes per day', () => {
    for (const date of DATES) {
      const all = Object.keys(counted).reduce((a, c) => a + get(counted, c, date), 0);
      expect([date, all]).toEqual([date, excel.perDay.TOTAL[date]]);
    }
  });

  it('November per-code month totals', () => {
    expect(monthCounts(counted)).toEqual({ R: 6255, R1: 291, D1: 302, D3: 2 });
    expect(Object.fromEntries(FOOTER_CODES.map((c) => [c, Object.values(excel.perDay[c]).reduce((a, b) => a + b, 0)]))).toEqual({
      R: 6255, R2: 0, R1: 291, D3: 2, D2: 0, D1: 302,
    });
  });

  it('per-row COUNTIF columns AL–AQ (where present) == parsed codes of that row', () => {
    expect(parsed.rows).toHaveLength(619);
    expect(excel.perRow.size).toBe(619 - 25); // not vacuous: every row with formulas is compared
    const bad: number[] = [];
    for (const row of parsed.rows) {
      const x = excel.perRow.get(row.src_row);
      if (!x) continue;
      const mine = countByDay([row]);
      if (FOOTER_CODES.some((c) => (x[c] ?? 0) !== sumCode(mine, c))) bad.push(row.src_row);
    }
    expect(bad).toEqual([]);
  });
});

const monthCounts = (t: CodeByDate) => Object.fromEntries(Object.keys(t).map((c) => [c, sumCode(t, c)]));

type Meals = { breakfast: number; lunch: number; dinner: number; bed_night: number };
/**
 * Independent reference: PRD §2.2 formulas written out by hand (NOT via seed flags or src/domain/rules), applied to
 * code counts — normally Excel's own bottom-row COUNTIFs (622–627), so domain output is checked against the file.
 */
function prdFormula(n: (code: string) => number): Meals {
  const [R, R1, R2, R3, D1, D2, D3] = ['R', 'R1', 'R2', 'R3', 'D1', 'D2', 'D3'].map(n);
  return {
    breakfast: R + R3 + D1 + D2 + D3,
    lunch: R + R2 + R3 + D2 + D3,
    dinner: R + R1 + R2 + R3 + D3,
    bed_night: R + R1 + R2 + R3,
  };
}
/** Excel bottom rows for one day; R3 has no bottom row (not in the file's legend) → 0, asserted unused in «a». */
const excelDay = (date: string) => prdFormula((c) => excel.perDay[c]?.[date] ?? 0);

describe('b. meals / bed-nights per day: src/domain/rules (A03-2) == PRD §2.2 formula over Excel bottom rows', () => {
  // Excel has NO per-day meal/bed rows: the bottom rows are per-code COUNTIFs (trustworthy, checked in «a»).
  // Its meal/bed figures exist only per employee row (AS–AV) and as the column-total row 621 — those are known-wrong:
  //  1. formulas shifted by one column (PRD §2.3): AS «Ор хоног» = R+R1+D3, AT «Өглөө» = D2+D1+Total,
  //     AU «Өдөр» = R2+D2+AS, AV «Орой» = R1+D2+AT;
  //  2. 25 employee rows have no AL–AV formulas at all, so row 621 undercounts (R 6066 vs 6255, D1 281 vs 302).
  // Hence the domain is asserted against the trustworthy bottom rows × the hand-written PRD formula.
  const stays = parsed.rows.flatMap((r) => Object.entries(r.days).map(([date, code]) => ({ date, code, shift_code: r.shift_code, room_no: r.room_no })));
  const summary = dailySummary(stays, stayCodes, iso(1), iso(LAST_DAY));
  const day = (date: string): Meals => {
    const d = summary.days.find((x) => x.date === date)!;
    return { breakfast: d.breakfast, lunch: d.lunch, dinner: d.dinner, bed_night: d.bed_nights };
  };

  it('seed stay_codes flags == PRD §2.2 table (hard-coded here, so a seed change cannot pass silently)', () => {
    expect(Object.fromEntries(stayCodes.map((s) => [s.code, [s.breakfast, s.lunch, s.dinner, s.bed_night]]))).toEqual({
      R: [1, 1, 1, 1], R1: [0, 0, 1, 1], R2: [0, 1, 1, 1], R3: [1, 1, 1, 1], D1: [1, 0, 0, 0], D2: [1, 1, 0, 0], D3: [1, 1, 1, 0],
    });
  });

  it('seed flags agree with the Excel legend (column E «3 meal / 2 meal / 1 meal»)', () => {
    const fromSeed = Object.fromEntries(
      Object.keys(excel.mealsLabel).map((c) => {
        const s = stayCodes.find((x) => x.code === c)!;
        return [c, s.breakfast + s.lunch + s.dinner];
      }),
    );
    expect(excel.mealsLabel).toEqual({ R: 3, R2: 2, R1: 1, D3: 3, D2: 2, D1: 1 });
    expect(fromSeed).toEqual(excel.mealsLabel);
  });

  it('dailySummary per day 1–30 == PRD formula over Excel bottom rows; meals == Σ count × legend; code_counts == bottom rows', () => {
    expect(summary.days.map((d) => d.date)).toEqual(DATES);
    for (const date of DATES) {
      const mine = day(date);
      expect([date, mine]).toEqual([date, excelDay(date)]);
      const legend = FOOTER_CODES.reduce((a, c) => a + excel.perDay[c][date] * excel.mealsLabel[c], 0);
      expect([date, mine.breakfast + mine.lunch + mine.dinner]).toEqual([date, legend]);
      const cc = summary.days.find((x) => x.date === date)!.code_counts;
      expect([date, FOOTER_CODES.map((c) => cc[c] ?? 0)]).toEqual([date, FOOTER_CODES.map((c) => excel.perDay[c][date])]);
    }
  });

  it('RulesAdapter (tests/fixtures/pipelines.ts → src/domain/rules) == PRD formula over Excel bottom rows, every day', () => {
    const got = rulesAdapter.dailyTotals(stays, stayCodes);
    // stays only span 11/01–11/25 (nothing pre-filled later) — the adapter covers exactly that span
    expect(Object.keys(got)).toEqual(DATES.slice(0, 25));
    for (const date of DATES) expect([date, got[date] ?? excelDay(date)]).toEqual([date, excelDay(date)]);
    for (const date of DATES.slice(25)) expect(excelDay(date)).toEqual({ breakfast: 0, lunch: 0, dinner: 0, bed_night: 0 });
  });

  it('sample days (shift-change days and the end of pre-fill)', () => {
    expect(day(iso(1))).toEqual({ breakfast: 297, lunch: 297, dinner: 297, bed_night: 295 }); // 295 R + 2 D3
    expect(day(iso(4))).toEqual({ breakfast: 295, lunch: 295, dinner: 446, bed_night: 446 }); // A in: 151 R1
    expect(day(iso(5))).toEqual({ breakfast: 446, lunch: 299, dinner: 299, bed_night: 299 }); // D out: 147 D1
    expect(day(iso(11))).toEqual({ breakfast: 287, lunch: 287, dinner: 427, bed_night: 427 }); // C in: 140 R1
    expect(day(iso(12))).toEqual({ breakfast: 427, lunch: 290, dinner: 290, bed_night: 290 }); // B out: 137 D1
    expect(day(iso(19))).toEqual({ breakfast: 158, lunch: 140, dinner: 140, bed_night: 140 }); // overtime out: 18 D1
    expect(day(iso(25))).toEqual({ breakfast: 140, lunch: 140, dinner: 140, bed_night: 140 });
    expect(day(iso(26))).toEqual({ breakfast: 0, lunch: 0, dinner: 0, bed_night: 0 }); // nothing pre-filled after 25th
  });

  it('month totals: dailySummary.totals == PRD formula over Excel bottom-row month sums (6546 / 6559 / 6257 / 6548)', () => {
    const excelMonth = prdFormula((c) => Object.values(excel.perDay[c] ?? {}).reduce((a, b) => a + b, 0));
    expect(excelMonth).toEqual({ bed_night: 6546, breakfast: 6559, lunch: 6257, dinner: 6548 });
    expect(summary.totals).toEqual({
      bed_nights: excelMonth.bed_night, breakfast: excelMonth.breakfast, lunch: excelMonth.lunch, dinner: excelMonth.dinner,
    });
    // also == the hand formula over the parser's own counts (a different path to the same file)
    expect(prdFormula((c) => monthCounts(counted)[c] ?? 0)).toEqual(excelMonth);
  });

  it('month totals vs Excel row 621 (known-wrong, documented)', () => {
    expect(excel.totalsRow).toBe(621);
    expect(excel.columnTotals).toMatchObject({
      R: 6066, R2: 0, R1: 291, D1: 281, D2: 0, D3: 2, Total: 6640,
      'Ор хоног': 6359, 'Өглөөний хоол': 6921, 'Өдрийн хоол': 6359, 'Оройн хоол': 7212,
    });
    expect(excel.rowsWithoutTotals).toHaveLength(25);
  });

  it('root cause reproduced: Excel shifted formulas over rows that have them == row 621 exactly', () => {
    const skip = new Set(excel.rowsWithoutTotals);
    const c = monthCounts(countByDay(parsed.rows.filter((r) => !skip.has(r.src_row))));
    const n = (k: string) => c[k] ?? 0;
    const total = n('R') + n('R2') + n('R1') + n('D1') + n('D2') + n('D3');
    const AS = n('R') + n('R1') + n('D3');
    const AT = n('D2') + n('D1') + total;
    const AU = n('R2') + n('D2') + AS;
    const AV = n('R1') + n('D2') + AT;
    expect({ total, AS, AT, AU, AV }).toEqual({
      total: excel.columnTotals.Total, AS: excel.columnTotals['Ор хоног'], AT: excel.columnTotals['Өглөөний хоол'],
      AU: excel.columnTotals['Өдрийн хоол'], AV: excel.columnTotals['Оройн хоол'],
    });
  });

  it('attendanceRowTotals per employee row: code_counts == Excel AL–AQ (594 rows with formulas); meals/beds == PRD formula on them', () => {
    let compared = 0;
    const bad: string[] = [];
    for (const row of parsed.rows) {
      const x = excel.perRow.get(row.src_row);
      if (!x) continue;
      compared++;
      const t = attendanceRowTotals(row.days, stayCodes);
      const counts = FOOTER_CODES.map((c) => t.code_counts[c] ?? 0);
      if (counts.join() !== FOOTER_CODES.map((c) => x[c] ?? 0).join()) bad.push(`${row.src_row} counts`);
      const ref = prdFormula((c) => x[c] ?? 0); // Excel's own per-row COUNTIFs, not its (shifted) AS–AV
      if (t.bed_nights !== ref.bed_night || t.breakfast !== ref.breakfast || t.lunch !== ref.lunch || t.dinner !== ref.dinner) bad.push(`${row.src_row} meals`);
    }
    expect(compared).toBe(594);
    expect(bad).toEqual([]);
  });
});

describe('b2. occupancy (PRD §6.2 «Дүүргэлтийн дүрэм», user decision 2026-12-09) per room per night from the file + rooms seed', () => {
  const schedules = fx.schedule as PairedSchedule[];
  const seedR = seedRooms();
  const seedNos = new Set(seedR.map((r) => r.room_no));
  const fileRooms = [...new Set(parsed.rows.map((r) => r.room_no).filter((x): x is string => !!x))];
  // PRD §5: a room in the attendance file but not in rooms gets auto-added (schema default room_size 4)
  const autoAdded = fileRooms.filter((r) => !seedNos.has(r));
  const rooms = [...seedR.map((r) => ({ room_no: r.room_no, room_size: r.room_size })), ...autoAdded.map((room_no) => ({ room_no, room_size: 4 }))];
  const sizeOf = new Map(rooms.map((r) => [r.room_no, r.room_size]));
  const groups = pairGroups(schedules);

  // ── Independent reference (no src/domain/rules or src/domain/schedule in this path): hand-coded PRD §2.2 bed-night codes,
  // own date arithmetic. User decision 2026-12-09 (PRD §6.2):
  //   a person with a bed-night code on day d sleeps in their room on night d and counts — arriving (R1) AND extended stayers
  //   (OVERTIME), no max-per-pair. A shift-change night is per room: a room with an R1 arrival on night d. In such a room EVERYONE
  //   leaving by D1 (shift bus) on the morning of d+1 is not counted, whether or not their own shift is ending (N, W, NEW, early
  //   leavers, R1-today→D1-tomorrow alike); in a room without an R1 arrival a D1 leaver still counts.
  //   File: R1 on 11/04, 11/11 only (11/18 D arrivals not pre-filled → nobody exempt on 11/18).
  //   Decided 2026-12-09 → over-capacity 11/04: 10, 11/11: 16 (user's figures). Other readings checked: every D1 leaver /
  //   exemption on every scheduled change date / R1 anywhere in camp → 9 / 10; R1 of the paired shift in the room → 12 / 16;
  //   + own shift off-site d+1 → 14 / 17.
  const BED = new Set(['R', 'R1', 'R2', 'R3']);
  const DAY_MS = 86_400_000;
  const dayNo = (d: string) => Date.parse(`${d}T00:00:00Z`) / DAY_MS;
  const nextDay = (d: string) => new Date((dayNo(d) + 1) * DAY_MS).toISOString().slice(0, 10);
  type Row = (typeof parsed.rows)[number];
  const refNight = (date: string) => {
    const byRoom = new Map<string, Row[]>();
    let noRoom = 0;
    for (const r of parsed.rows) {
      if (!BED.has(r.days[date] ?? '')) continue;
      if (r.room_no) byRoom.set(r.room_no, [...(byRoom.get(r.room_no) ?? []), r]);
      else noRoom++;
    }
    const next = nextDay(date);
    const occupied = new Map<string, number>();
    let exempt = 0;
    for (const [room, people] of byRoom) {
      const swap = people.some((p) => p.days[date] === 'R1');
      const out = people.filter((p) => swap && p.days[next] === 'D1');
      exempt += out.length;
      occupied.set(room, people.length - out.length);
    }
    return { date, occupied, exempt, noRoom };
  };
  const ref = DATES.map(refNight);
  const refOf = (date: string) => ref.find((n) => n.date === date)!;
  const overOf = (m: Map<string, number>) => [...m].filter(([room, n]) => n > sizeOf.get(room)!).map(([room, n]) => `${room}:${n}`).sort();
  const level = (room: string, n: number) => (n > sizeOf.get(room)! ? 'хэтэрсэн' : n === sizeOf.get(room)! ? 'дүүрсэн' : 'сул');

  // ── Domain under test: RulesAdapter.roomNight (src/domain/rules nightOccupancy + occupancyLevel), every room with a stay that day.
  const domainNight = (date: string) => {
    const byRoom = new Map<string, Occupant[]>();
    parsed.rows.forEach((r, i) => {
      const code = r.days[date];
      // next_code = tomorrow's stays code (as the API's occupantsStmt reads it); D1 in a room with an R1 arrival → not counted
      if (code && r.room_no)
        byRoom.set(r.room_no, [...(byRoom.get(r.room_no) ?? []), { employee_id: i, shift_code: r.shift_code, code, next_code: r.days[nextDay(date)] ?? null }]);
    });
    const out: Record<string, [number, string]> = {};
    for (const [room, occ] of byRoom) {
      const got = rulesAdapter.roomNight({ room_size: sizeOf.get(room)!, under_repair: 0 }, occ, schedules, date);
      if (got.occupied) out[room] = [got.occupied, got.level];
    }
    return out;
  };
  const refRooms = (date: string) =>
    Object.fromEntries([...refOf(date).occupied].filter(([, n]) => n).map(([room, n]) => [room, [n, level(room, n)] as [number, string]]));
  const SHIFT_CHANGE = [iso(4), iso(11)]; // the only nights with an R1 arrival in the file (D1 on 11/19 after 11/18: no R1 that night)

  it('rooms: seed has 147 (all size 4); all 103 rooms of the file are in the seed → nothing auto-added', () => {
    expect(seedR).toHaveLength(147);
    expect(new Set(seedR.map((r) => r.room_size))).toEqual(new Set([4]));
    expect(fileRooms).toHaveLength(103); // PRD §2.3
    expect(autoAdded).toEqual([]);
  });

  it('reference conservation: Σ room occupancy + exempt departing + on-site without room == bed-nights (Excel bottom rows)', () => {
    for (const n of ref) {
      const sum = [...n.occupied.values()].reduce((a, b) => a + b, 0);
      expect([n.date, sum + n.exempt + n.noRoom]).toEqual([n.date, excelDay(n.date).bed_night]);
    }
    expect(Object.fromEntries(ref.filter((n) => n.exempt).map((n) => [n.date.slice(8), n.exempt]))).toEqual({ '04': EXEMPT_04, '11': EXEMPT_11 });
    expect(ref.filter((n) => n.exempt).map((n) => n.date)).toEqual(SHIFT_CHANGE);
  });

  it('reference: room 706 on 11/04 = 3 D + 4 A R1; one D leaves 11/05 D1, two D stay to 11/12 → 6 (over size 4)', () => {
    const people = parsed.rows.filter((r) => r.room_no === '706' && BED.has(r.days[iso(4)] ?? ''));
    expect(people.map((p) => `${p.shift_code}:${p.days[iso(4)]}/${p.days[iso(5)]}`).sort()).toEqual([
      'A:R1/R', 'A:R1/R', 'A:R1/R', 'A:R1/R', 'D:R/D1', 'D:R/R', 'D:R/R',
    ]);
    expect(people.filter((p) => p.shift_code === 'D' && p.days[iso(5)] === 'R').every((p) => p.days[iso(12)] === 'D1')).toBe(true);
    expect(refOf(iso(4)).occupied.get('706')).toBe(6);
  });

  it('reference: over-capacity rooms per night (size 4)', () => {
    expect(Object.fromEntries(ref.map((n) => [n.date.slice(8), overOf(n.occupied).length]))).toEqual({
      ...Object.fromEntries(['01', '02', '03'].map((d) => [d, 7])), '04': 10,
      ...Object.fromEntries(['05', '06', '07', '08', '09', '10'].map((d) => [d, 9])), '11': 16,
      ...Object.fromEntries(['12', '13', '14', '15', '16', '17'].map((d) => [d, 10])), '18': 10,
      ...Object.fromEntries(['19', '20', '21', '22', '23', '24', '25'].map((d) => [d, 1])),
      ...Object.fromEntries(['26', '27', '28', '29', '30'].map((d) => [d, 0])),
    });
    expect(overOf(refOf(iso(4)).occupied)).toEqual(OVER_04);
    expect(overOf(refOf(iso(11)).occupied)).toEqual(OVER_11);
    expect(overOf(refOf(iso(18)).occupied)).toEqual(OVER_18);
    expect(overOf(refOf(iso(19)).occupied)).toEqual(['736:7']);
  });

  it('domain == reference for every room on every non-shift-change night (occupied + level)', () => {
    for (const date of DATES.filter((d) => !SHIFT_CHANGE.includes(d))) expect([date, domainNight(date)]).toEqual([date, refRooms(date)]);
  });

  it('domain == reference for every room on shift-change night 11/04 (10 over-capacity)', () => {
    expect(overOf(refOf(iso(4)).occupied)).toHaveLength(10);
    expect(domainNight(iso(4))).toEqual(refRooms(iso(4)));
  });
  it('domain == reference for every room on shift-change night 11/11 (16 over-capacity)', () => {
    expect(overOf(refOf(iso(11)).occupied)).toHaveLength(16);
    expect(domainNight(iso(11))).toEqual(refRooms(iso(11)));
  });
  it('domain == reference for every room on 11/18 (D1 on 11/19 but no R1 arrival → nobody exempt, 10 over-capacity)', () => {
    expect(refOf(iso(18)).exempt).toBe(0);
    expect(domainNight(iso(18))).toEqual(refRooms(iso(18)));
  });
  it('domain: room 706 on 11/04 = 6 people, хэтэрсэн', () => {
    expect(domainNight(iso(4))['706']).toEqual([6, 'хэтэрсэн']);
  });

  it('pair groups from the room → shifts in the file: A+D 42, B+C 28 rooms (both shifts present), 18 skewed (PRD §6.2)', () => {
    const roomShifts = new Map<string, Set<string>>();
    for (const r of parsed.rows) if (r.room_no && r.shift_code) roomShifts.set(r.room_no, new Set([...(roomShifts.get(r.room_no) ?? []), r.shift_code]));
    const warnings = skewedRoomWarnings(rooms, roomShifts, schedules);
    expect(warnings).toHaveLength(18);
    const skewed = warnings.map((w) => /^Өрөө (\S+):/.exec(w)![1]).sort();
    expect(skewed).toEqual(SKEWED_ROOMS);
    const rotating = (room: string) => [...(roomShifts.get(room) ?? [])].filter((c) => groups.has(c));
    const inGroup = (g: string) => fileRooms.filter((r) => !skewed.includes(r) && rotating(r).length && groups.get(rotating(r)[0]) === g);
    const both = (g: string) => inGroup(g).filter((r) => g.split('+').every((c) => roomShifts.get(r)!.has(c)));
    // Confirmed by the user 2026-12-09: PRD §6.2 «A+D 42, B+C 28 өрөө» = rooms housing BOTH shifts of the pair;
    // rooms with only one of the pair (8 + 2) are not part of those figures (50 / 30 with them).
    expect({ AD: both('A+D').length, BC: both('B+C').length }).toEqual({ AD: 42, BC: 28 });
    expect({ AD: inGroup('A+D').length, BC: inGroup('B+C').length }).toEqual({ AD: 50, BC: 30 });
    expect(inGroup('A+D').filter((r) => !both('A+D').includes(r)).sort()).toEqual(['101', '102', '816', '834', '902', '909', '910', '911']);
    expect(inGroup('B+C').filter((r) => !both('B+C').includes(r)).sort()).toEqual(['104', '906']);
    // the other 5 rooms hold no scheduled shift: S, BUS (driver rooms 912/913), W
    expect(fileRooms.filter((r) => !rotating(r).length).sort()).toEqual(['716', '815', '912', '913', '924']);
  });
});

describe('c. schedule autofill (A03-1) reproduces the pre-filled days through the 25th', () => {
  // realdata.test.ts replays 11/01–11/18 from an 11/10 import state. Missing there and asserted here:
  // the whole pre-filled window 11/01–11/25 built from arrival/departure codes only (+ ShiftChange OVERTIME),
  // and per-day totals vs the Excel bottom rows.
  const schedule: ShiftSchedule[] = fx.schedule;
  const sched = (c: string | null) => schedule.find((s) => s.shift_code === c);
  const PREFILL_END = iso(25);
  const window = eachDay(iso(1), PREFILL_END);

  const overtime = new Map<string, string[]>();
  for (const r of fx.shiftChange.rows) {
    if (r.note !== 'OVERTIME') continue;
    const k = empCodeKey(r.emp_code) ?? `${r.surname}|${r.name}`.toLowerCase();
    overtime.set(k, [...(overtime.get(k) ?? []), r.date]);
  }
  const inferred: Record<string, number> = {};
  const SHIFT_CHANGE_DATES = new Set(fx.shiftChange.rows.map((r) => r.date));
  const keyOf = (r: (typeof parsed.rows)[number]) => empCodeKey(r.emp_code) ?? `${r.surname}|${r.name}`.toLowerCase();

  /** Autofill from the row's own arrival (R1–R3) / departure (D1–D3) codes; R days are left to the planner. */
  const autofill = (row: (typeof parsed.rows)[number], s: ShiftSchedule): Map<string, string> => {
    const p = new StayPlanner([]);
    const opts = { source: AUTO, room_no: row.room_no } as const;
    const events: Array<{ date: string; run: () => void }> = [];
    if (row.days[iso(1)] === 'R') {
      // Carried over from October = an arrival before the month: R until the day before the own shift's next
      // departure (PRD §3 rule 2; e.g. A rows on site 11/01 stay to 11/18, D rows to 11/04).
      events.push({ date: iso(1), run: () => p.extend({ ...opts, from: iso(1), until: addDays(departureForArrival(s, iso(1)), -1) }) });
    }
    for (const [date, code] of Object.entries(row.days)) {
      if (isArrivalCode(code)) events.push({ date, run: () => p.arrive({ ...opts, date, code, departure: departureForArrival(s, date) }) });
      else if (isDepartureCode(code)) events.push({ date, run: () => p.depart({ ...opts, date, code }) });
    }
    const extend = (date: string) => events.push({ date, run: () => p.extend({ ...opts, from: date, until: nextChangeDay(schedule, date)! }) });
    for (const date of overtime.get(keyOf(row)) ?? []) extend(date);
    // OVERTIME on scheduled out days not covered by docs/ShiftChange.xlsx (11/05, 11/19): the file shows R instead of
    // a D-code on the out day after an on-site day → inferred OVERTIME (the extension length is what is asserted).
    for (const date of window) {
      if (SHIFT_CHANGE_DATES.has(date) || !shiftsDepartingOn(schedule, date).includes(s.shift_code)) continue;
      const prev = row.days[addDays(date, -1)];
      if (row.days[date] === 'R' && prev && isOnsiteCode(prev)) {
        extend(date);
        inferred[date] = (inferred[date] ?? 0) + 1;
      }
    }
    events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).forEach((e) => e.run());
    return new Map(p.snapshot().map((x) => [x.date, x.code]));
  };

  const scheduled = parsed.rows.filter((r) => sched(r.shift_code));
  const results = scheduled.map((row) => {
    const got = autofill(row, sched(row.shift_code)!);
    const diff = window.filter((d) => (got.get(d) ?? '') !== (row.days[d] ?? '')).map((d) => `${d.slice(8)}:${got.get(d) ?? '-'}≠${row.days[d] ?? '-'}`);
    return { row, got, diff };
  });

  it('seed schedule is the PRD §3 table', () => {
    expect(fx.schedule.map((s) => [s.shift_code, s.anchor_in_date, s.cycle_days, s.onsite_days, s.pair_code])).toEqual([
      ['A', '2026-11-04', 28, 14, 'D'], ['C', '2026-11-11', 28, 14, 'B'], ['D', '2026-11-18', 28, 14, 'A'], ['B', '2026-11-25', 28, 14, 'C'],
    ]);
  });

  it('A/B/C/D rows: autofilled 11/01–11/25 equals the file except the documented manual rows (583/585)', () => {
    expect(scheduled).toHaveLength(585);
    expect(fx.shiftChange.rows.filter((r) => r.note === 'OVERTIME').map((r) => r.date)).toEqual(Array(18).fill(iso(12)));
    // inferred OVERTIME (R on own out day, no ShiftChange file for it): 29 D rows on 11/05 → R to 11/11, 24 A rows on 11/19 → R to 11/25
    expect(inferred).toEqual({ [iso(5)]: 29, [iso(19)]: 24 });
    const mismatched = Object.fromEntries(results.filter((x) => x.diff.length).map((x) => [`${x.row.shift_code} ${x.row.emp_code ?? x.row.raw_id}`, x.diff]));
    expect(mismatched).toEqual(KNOWN_AUTOFILL_DIFF);
  });

  it('per-day totals: autofilled A–D + other rows as-is == Excel bottom rows, 11/01–11/25 (only the manual rows differ)', () => {
    const merged = countByDay([
      ...results.map((x) => ({ days: Object.fromEntries(x.got) })),
      ...parsed.rows.filter((r) => !sched(r.shift_code)).map((r) => ({ days: r.days })),
    ]);
    const diff: Record<string, number> = {};
    for (const code of FOOTER_CODES) {
      for (const d of window) {
        const delta = get(merged, code, d) - excel.perDay[code][d];
        if (delta) diff[`${code} ${d.slice(8)}`] = delta;
      }
    }
    expect(diff).toEqual(KNOWN_TOTAL_DIFF);
  });

  it('11/19–11/25 (not covered by realdata.test.ts): R per day by source == Excel 140', () => {
    for (const d of eachDay(iso(19), PREFILL_END)) {
      const by: Record<string, number> = {};
      for (const x of results) if (x.got.get(d) === 'R') by[x.row.shift_code!] = (by[x.row.shift_code!] ?? 0) + 1;
      by.other = parsed.rows.filter((r) => !sched(r.shift_code) && r.days[d] === 'R').length;
      expect([d, by]).toEqual([d, { A: 24, C: 113, other: 3 }]); // C = PRD §3 «11/11 C 113»; A = 11/19 overtime
      expect([d, Object.values(by).reduce((a, b) => a + b, 0)]).toEqual([d, excel.perDay.R[d]]);
    }
    // the departure day itself (C out 11/26) is not written by autofill and is empty in the file
    expect(results.filter((x) => x.got.has(iso(26)))).toHaveLength(0);
  });
});

/**
 * Measured 2026-12-09 — manual edits no rule can produce (both also in realdata.test.ts KNOWN_MANUAL; its other three,
 * D 02104/02125/05311 «12: D1», are reproduced here because D-codes are inputs and 11/05 OVERTIME is inferred):
 *   B 37124 — arrived with A on 11/04 (R1) and stayed with A to 11/18; the rule gives R only to 11/11 (B out 11/12).
 *   B 17166 — R stops after 11/10 with no D-code; the rule keeps R on 11/11.
 */
const KNOWN_AUTOFILL_DIFF: Record<string, string[]> = {
  'B 17166': ['11:R≠-'],
  'B 37124': ['12', '13', '14', '15', '16', '17', '18'].map((d) => `${d}:-≠R`),
};
/** autofilled − Excel per day: exactly the two rows above (+1 R on 11/11 from 17166, −1 R 11/12–18 from 37124) */
const KNOWN_TOTAL_DIFF: Record<string, number> = {
  'R 11': 1, 'R 12': -1, 'R 13': -1, 'R 14': -1, 'R 15': -1, 'R 16': -1, 'R 17': -1, 'R 18': -1,
};

// Gated on A09_API (a running `wrangler dev` on a FRESH local D1 — see tests/fixtures/pipelines.ts); skipped offline so
// `npm run verify` needs no server. Tests run in order and build on each other (one import, re-import, manual edit, ShiftChange).
describe.skipIf(!importPipeline)('d. A02-3 import pipeline (POST /api/import/* → local D1, read back over the API)', () => {
  const p = importPipeline!;
  const FILE = 'Өрөө бүртгэл.xlsx';
  const DEVICE = 'a09-1';
  const attendanceBody = { file_name: FILE, file_kind: 'attendance' as const, month: MONTH, attendance_rows: parsed.rows };
  const dryRun = async () => (await p.call<ImportDryRunResponse>('POST', '/api/import/dry-run', attendanceBody)).body;
  const commit = async (resolutions: ImportResolution[] = []) =>
    (await p.call<ImportCommitResponse>('POST', '/api/import/commit', { ...attendanceBody, device: DEVICE, resolutions })).body;
  const report = async () => (await p.call<AttendanceReportResponse>('GET', `/api/reports/attendance?month=${MONTH}`)).body.rows;
  const employees = async () => {
    const out: EmployeeDto[] = [];
    let cursor: string | null = null;
    do {
      const { body }: { body: ListEmployeesResponse } = await p.call<ListEmployeesResponse>('GET', `/api/employees?limit=200${cursor ? `&cursor=${cursor}` : ''}`);
      out.push(...body.items);
      cursor = body.next_cursor;
    } while (cursor);
    return out;
  };
  const WITH_DAYS = parsed.rows.filter((r) => Object.keys(r.days).length).length; // 577
  const cells = (rows: ReadonlyArray<{ days: Record<string, string> }>) => rows.reduce((a, r) => a + Object.keys(r.days).length, 0);
  let importId = 0;
  let logAfterFirst = 0;

  it('fresh D1; dry-run writes nothing: 619 rows all «шинэ» (added 619), 6850 day cells, 0 conflicts (parser issues 0), 18 skewed-room warnings', async () => {
    expect(await employees()).toEqual([]);
    expect(await p.history()).toEqual([]);
    const res = await dryRun();
    expect(res.summary).toEqual({ rows: 619, added: 619, changed: 0, unchanged: 0, conflicts: parsed.issues.length });
    expect(parsed.issues).toHaveLength(0);
    expect(res.conflicts).toEqual([]);
    expect(res.warnings).toHaveLength(SKEWED_ROOMS.length);
    expect(res.diff.every((d) => d.status === 'шинэ' && d.employee_id === null)).toBe(true);
    expect(cells(parsed.rows)).toBe(6850);
    expect(await employees()).toEqual([]);
    expect(await report()).toEqual([]);
    expect(await p.history()).toEqual([]);
  });

  it('commit: per-day × per-code counts of D1 stays (read back) == Excel bottom rows 622–627 for 11/01–11/30', async () => {
    const res = await commit();
    expect(res).toMatchObject({ ok: true, added: 619, changed: 0, skipped: 0 });
    importId = res.import_id;
    const rows = await report();
    const back = countByDay(rows);
    const diff: string[] = [];
    for (const code of FOOTER_CODES) for (const date of DATES) if (get(back, code, date) !== excel.perDay[code][date]) diff.push(`${code} ${date}`);
    expect(diff).toEqual([]);
    for (const date of DATES) expect([date, Object.keys(back).reduce((a, c) => a + get(back, c, date), 0)]).toEqual([date, excel.perDay.TOTAL[date]]);
  });

  it('commit: stays == Σ parsed day cells (6850), employees == 619 parsed rows; emp_code kept as TEXT with leading zero (02103)', async () => {
    const rows = await report(); // the report lists employees with ≥1 stay that month: 577 (42 file rows have no day code)
    expect(rows).toHaveLength(WITH_DAYS);
    expect(parsed.rows.length - WITH_DAYS).toBe(42);
    expect(cells(rows)).toBe(6850);
    const emps = await employees();
    expect(emps).toHaveLength(619);
    expect(emps.filter((e) => e.emp_code === '02103')).toHaveLength(1);
    expect(emps.every((e) => e.emp_code === null || typeof e.emp_code === 'string')).toBe(true);
    // same multiset of emp_code as the file (leading zeros intact)
    const codes = (xs: ReadonlyArray<{ emp_code: string | null }>) => xs.map((x) => x.emp_code ?? '∅').sort();
    expect(codes(emps)).toEqual(codes(parsed.rows));
  });

  it('commit: §2.4 rows kept with status (no room 15+1 raw_room «рбарам», no shift, no ID 28 with raw_id) — none dropped', async () => {
    const rows = await report();
    const noRoom = parsed.rows.filter((r) => !r.room_no);
    expect(noRoom).toHaveLength(16);
    expect(noRoom.filter((r) => r.raw_room).map((r) => r.raw_room)).toEqual(['рбарам']);
    const withDays = parsed.rows.filter((r) => Object.keys(r.days).length);
    expect(rows.filter((r) => !r.room_no)).toHaveLength(withDays.filter((r) => !r.room_no).length);
    expect(rows.filter((r) => !r.shift_code)).toHaveLength(withDays.filter((r) => !r.shift_code).length);
    const noId = parsed.rows.filter((r) => !r.emp_code);
    expect(noId).toHaveLength(28);
    const emps = await employees();
    expect(emps.filter((e) => !e.emp_code).map((e) => e.raw_id ?? '').sort()).toEqual(noId.map((r) => r.raw_id ?? '').sort());
    // raw_room survives on the stays of the «рбарам» row
    const src = noRoom.find((r) => r.raw_room)!;
    const emp = emps.find((e) => e.surname === src.surname && e.name === src.name && (e.emp_code ?? null) === (src.emp_code ?? null))!;
    const { body } = await p.call<GetStaysResponse>('GET', `/api/employees/${emp.id}/stays?month=${MONTH}`);
    expect(body.stays.length).toBe(Object.keys(src.days).length);
    expect(body.stays.every((s) => s.room_no === null && s.raw_room === 'рбарам' && s.source === 'импорт')).toBe(true);
  });

  it('commit: one batch — change_log of the import = 619 employee.create + 577 stays.bulk (dates Σ 6850) + 1 import.commit, one op_id', async () => {
    const log = await p.history({ import_id: importId });
    const by = (a: string) => log.filter((x) => x.action === a);
    expect(Object.fromEntries([...new Set(log.map((x) => x.action))].map((a) => [a, by(a).length]))).toEqual({
      'employee.create': 619, 'stays.bulk': WITH_DAYS, 'import.commit': 1,
    });
    // Tx logs stays per employee in import mode (worker/src/api/write.ts 'bulk'): every written stay is inside a log row's new_value
    expect(by('stays.bulk').reduce((a, x) => a + Object.values(JSON.parse(x.new_value!)).filter(Boolean).length, 0)).toBe(6850);
    expect(log.every((x) => x.source === 'import' && x.device === DEVICE)).toBe(true);
    expect(new Set(log.map((x) => x.at)).size).toBe(1); // Tx.now — written by one db.batch()
    expect(await p.history()).toHaveLength(log.length); // nothing written outside the import
    if (p.sql) expect(p.sql(`SELECT count(DISTINCT op_id) AS n, count(*) AS c FROM change_log WHERE import_id = ${importId}`)).toEqual([{ n: 1, c: log.length }]);
    logAfterFirst = log.length;
  });

  it('re-import idempotency: dry-run of the same rows → added 0, changed 0, unchanged 619; commit writes no stays / employees', async () => {
    const res = await dryRun();
    expect(res.summary).toEqual({ rows: 619, added: 0, changed: 0, unchanged: 619, conflicts: 0 });
    const c = await commit();
    expect(c).toMatchObject({ added: 0, changed: 0, skipped: 0 });
    const log = await p.history({ import_id: c.import_id });
    expect(log.map((x) => x.action)).toEqual(['import.commit']); // only the import marker, no data rows
    expect((await p.history()).length).toBe(logAfterFirst + 1);
    expect(cells(await report())).toBe(6850);
  });

  it('re-import after a manual edit (source=гараар) → that day reported as conflict, not overwritten (PRD §3 rule 4)', async () => {
    const emp = (await employees()).find((e) => e.emp_code === '02103')!;
    const src = parsed.rows.find((r) => r.emp_code === '02103')!;
    const date = Object.keys(src.days).find((d) => src.days[d] === 'R')!;
    const before = (await p.call<GetStaysResponse>('GET', `/api/employees/${emp.id}/stays?month=${MONTH}`)).body.stays.find((s) => s.date === date)!;
    await p.call('PUT', `/api/employees/${emp.id}/stays`, {
      device: DEVICE, expected_updated_at: emp.updated_at, days: [{ date, code: 'D2', expected_updated_at: before.updated_at }],
    });
    const res = await dryRun();
    expect(res.conflicts.map((c) => [c.kind, c.src_row, c.date])).toEqual([['manual_edit_differs', src.src_row, date]]);
    expect(res.summary.added).toBe(0);
    const c = await commit(); // no resolution → the manual day is kept
    expect(c.changed).toBe(0);
    const after = (await p.call<GetStaysResponse>('GET', `/api/employees/${emp.id}/stays?month=${MONTH}`)).body.stays.find((s) => s.date === date)!;
    expect([after.code, after.source]).toEqual(['D2', 'гараар']);
    expect(get(countByDay(await report()), 'D2', date)).toBe(1);
  });

  it('ShiftChange.xlsx after the November import: 293 rows, 0 conflicts; commit = 293 shift_changes + employee updates, stays already match', async () => {
    const body = { file_name: 'ShiftChange.xlsx', file_kind: 'shiftchange' as const, month: null, shiftchange_rows: fx.shiftChange.rows };
    expect(fx.shiftChange.rows).toHaveLength(293);
    const staysOf = async () => (await report()).map((r) => `${r.emp_code ?? ''}|${r.surname}|${r.name}|${r.room_no}|${JSON.stringify(r.days)}`).sort();
    const before = await staysOf();
    const dry = (await p.call<ImportDryRunResponse>('POST', '/api/import/dry-run', body)).body;
    expect(dry.summary).toEqual({ rows: 293, added: 0, changed: 293, unchanged: 0, conflicts: 0 });
    // A06-3 (PRD §2.9, user decision 2026-12-09): shift_code differences are listed, never written automatically
    expect(dry.shift_code_changes.map((x) => `${x.old}→${x.new}`).sort()).toEqual(['B→A', 'B→A', 'B→A', 'B→D']);
    const c = (await p.call<ImportCommitResponse>('POST', '/api/import/commit', { ...body, device: DEVICE, resolutions: [] })).body;
    expect(c).toMatchObject({ added: 0, changed: 293, skipped: 0, shift_codes_changed: 0 });
    const log = await p.history({ import_id: c.import_id });
    const actions = Object.fromEntries([...new Set(log.map((x) => x.action))].map((a) => [a, log.filter((x) => x.action === a).length]));
    // in→R1 / out→D1 of the file are already in the attendance import → no stay write; employee fields (phone, department, …)
    // updated from the file. Was 436 before A06-3: the 4 shift_code updates (B→A ×3, B→D) are no longer automatic
    // (commit without shift_code_choices = «хэвээр» for all).
    expect(actions).toEqual({ 'shift_changes.insert': 293, 'employee.update': 432, 'import.commit': 1 });
    expect(log.some((x) => x.field === 'shift_code')).toBe(false);
    const emps = new Map((await employees()).map((e) => [e.id, e]));
    for (const x of dry.shift_code_changes) expect(emps.get(x.employee_id)!.shift_code).toBe(x.old);
    expect(new Set(log.map((x) => x.at)).size).toBe(1);
    expect(log.every((x) => x.source === 'import' && x.import_id === c.import_id)).toBe(true);
    expect(await staysOf()).toEqual(before);
  });

  it('ShiftChange shift_code choices (A06-3): «хэвээр» still listed after commit; «солих» writes + employee.update log; bad choice → 400', async () => {
    const body = { file_name: 'ShiftChange.xlsx', file_kind: 'shiftchange' as const, month: null, shiftchange_rows: fx.shiftChange.rows };
    const dry = (await p.call<ImportDryRunResponse>('POST', '/api/import/dry-run', body)).body;
    expect(dry.shift_code_changes).toHaveLength(4); // the previous commit kept all
    const [first, second] = dry.shift_code_changes;
    // invalid choices → 400 validation, nothing written
    const bad = async (shift_code_choices: unknown) =>
      (await p.call<{ error: { code: string } }>('POST', '/api/import/commit', { ...body, device: DEVICE, resolutions: [], shift_code_choices }, [400])).body;
    expect((await bad([{ employee_id: 999999, apply: true }])).error.code).toBe('validation');
    expect((await bad([{ employee_id: first.employee_id, apply: true }, { employee_id: first.employee_id, apply: false }])).error.code).toBe('validation');
    expect((await bad([{ employee_id: first.employee_id, apply: 'yes' }])).error.code).toBe('validation');
    expect(
      (await p.call<{ error: { code: string } }>('POST', '/api/import/commit', {
        file_name: 'x.xlsx', file_kind: 'attendance', month: MONTH, attendance_rows: [], device: DEVICE, resolutions: [],
        shift_code_choices: [{ employee_id: first.employee_id, apply: true }],
      }, [400])).body.error.code,
    ).toBe('validation');

    const c = (
      await p.call<ImportCommitResponse>('POST', '/api/import/commit', {
        ...body, device: DEVICE, resolutions: [],
        shift_code_choices: [{ employee_id: first.employee_id, apply: true }, { employee_id: second.employee_id, apply: false }],
      })
    ).body;
    expect(c.shift_codes_changed).toBe(1);
    const log = await p.history({ import_id: c.import_id });
    expect(log.filter((x) => x.action === 'employee.update').map((x) => [x.employee_id, x.field, x.old_value, x.new_value])).toEqual([
      [first.employee_id, 'shift_code', first.old, first.new],
    ]);
    expect(new Set(log.map((x) => x.at)).size).toBe(1); // one batch with the rest of the commit
    if (p.sql) {
      const ops = p.sql(`SELECT DISTINCT op_id FROM change_log WHERE import_id = ${c.import_id}`);
      expect(ops).toHaveLength(1);
    }
    const emps = new Map((await employees()).map((e) => [e.id, e]));
    expect(emps.get(first.employee_id)!.shift_code).toBe(first.new);
    expect(emps.get(second.employee_id)!.shift_code).toBe(second.old);
    const again = (await p.call<ImportDryRunResponse>('POST', '/api/import/dry-run', body)).body;
    expect(again.shift_code_changes.map((x) => x.employee_id)).toEqual(dry.shift_code_changes.slice(1).map((x) => x.employee_id));
  });
});
/** Reference over-capacity rooms (room:people, size 4) on the shift-change nights, user decision 2026-12-09 (PRD §6.2). */
const OVER_04 = ['706:6', '708:5', '710:7', '736:6', '740:5', '743:5', '821:5', '824:5', '934:7', '941:5'];
const OVER_11 = [
  '705:5', '706:6', '708:5', '710:7', '725:5', '728:5', '730:5', '734:5', '736:7', '743:5', '821:5', '824:5', '915:5', '916:5', '934:7', '941:5',
];
// 11/18: no R1 arrival in any room → nobody exempt (the D1 leavers of 11/19 still count)
const OVER_18 = ['705:5', '725:5', '728:5', '730:5', '734:5', '736:7', '743:5', '824:5', '915:5', '916:5'];
/** People exempted (in a room with an R1 arrival, leaving by D1 the next morning) — 130 / 109. */
const EXEMPT_04 = 130;
const EXEMPT_11 = 109;
/** skewedRoomWarnings on the file (PRD §6.2 «хазайсан 18 өрөө») */
/** (824/826 are the new-hire rooms — mixed shifts there are expected but still warned) */
const SKEWED_ROOMS = ['105', '707', '725', '735', '741', '742', '821', '824', '826', '901', '904', '905', '907', '922', '923', '929', '941', '945'];
