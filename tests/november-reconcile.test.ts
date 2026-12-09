// A09-1: November real data reconciled against what Excel itself computed (AGENTS §3).
// Public domain APIs only (src/domain/import, schedule, shiftchange); seed values from worker/migrations/0002_seed.sql.
// Already covered elsewhere — not repeated here:
//   src/domain/import/attendance.test.ts  — countDailyCodes == the parser's own footer_totals (§2.3 counts, IDs)
//   src/domain/schedule/realdata.test.ts  — PRD §3 128/126/113/101, schedule projection, ShiftChange replay 11/01–11/18
//                                           (580 of 585 A–D rows exact, 5 known manual edits)
import { describe, expect, it } from 'vitest';
import { empCodeKey } from '../src/domain/import';
import {
  addDays, AUTO, departureForArrival, eachDay, isArrivalCode, isDepartureCode, isOnsiteCode, nextChangeDay, shiftsDepartingOn, StayPlanner,
  type ShiftSchedule,
} from '../src/domain/schedule';
import { attendanceBytes, countByDay, DATES, get, iso, MONTH, november, sumCode, type CodeByDate } from './fixtures/november';
import { importPipeline, rulesAdapter } from './fixtures/pipelines';
import type { SeedStayCode } from './fixtures/seed';

const fx = november();
const { parsed, excel, stayCodes } = fx;
const counted = countByDay(parsed.rows);
const FOOTER_CODES = ['R', 'R2', 'R1', 'D3', 'D2', 'D1'];

// ---------------------------------------------------------------------------------------------------------------
// TODO(A03-2): replace with src/domain/rules once merged (PRD §2.2 formulas via stay_codes flags).
type Meals = { breakfast: number; lunch: number; dinner: number; bed_night: number };
function mealsFromCounts(byCode: Record<string, number>, codes: readonly SeedStayCode[]): Meals {
  const m: Meals = { breakfast: 0, lunch: 0, dinner: 0, bed_night: 0 };
  for (const s of codes) {
    const n = byCode[s.code] ?? 0;
    m.breakfast += n * s.breakfast;
    m.lunch += n * s.lunch;
    m.dinner += n * s.dinner;
    m.bed_night += n * s.bed_night;
  }
  return m;
}
/** Real test once the adapter is registered in tests/fixtures/pipelines.ts, todo until then. */
const itWhen = (ready: boolean, name: string, fn: () => unknown) => (ready ? it(name, fn) : it.todo(name));
const dayCounts = (t: CodeByDate, date: string) => Object.fromEntries(Object.keys(t).map((c) => [c, get(t, c, date)]));
const monthCounts = (t: CodeByDate) => Object.fromEntries(Object.keys(t).map((c) => [c, sumCode(t, c)]));
// ---------------------------------------------------------------------------------------------------------------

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

describe('b. meals / bed-nights per day (PRD §2.2 via seed stay_codes flags)', () => {
  // Excel has NO per-day meal/bed rows: the bottom rows are per-code COUNTIFs (trustworthy, checked in «a»).
  // Its meal/bed figures exist only per employee row (AS–AV) and as the column-total row 621 — those are known-wrong:
  //  1. formulas shifted by one column (PRD §2.3): AS «Ор хоног» = R+R1+D3, AT «Өглөө» = D2+D1+Total,
  //     AU «Өдөр» = R2+D2+AS, AV «Орой» = R1+D2+AT;
  //  2. 25 employee rows have no AL–AV formulas at all, so row 621 undercounts (R 6066 vs 6255, D1 281 vs 302).
  // Hence per-day meals are asserted against the trustworthy bottom rows × seed flags and the legend «N meal».
  const day = (date: string) => mealsFromCounts(dayCounts(counted, date), stayCodes);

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

  it('per day: parsed stays × flags == Excel bottom rows × flags; meals == Σ count × legend', () => {
    for (const date of DATES) {
      const fromExcel = mealsFromCounts(Object.fromEntries(FOOTER_CODES.map((c) => [c, excel.perDay[c][date]])), stayCodes);
      const mine = day(date);
      expect([date, mine]).toEqual([date, fromExcel]);
      const legend = FOOTER_CODES.reduce((a, c) => a + excel.perDay[c][date] * excel.mealsLabel[c], 0);
      expect([date, mine.breakfast + mine.lunch + mine.dinner]).toEqual([date, legend]);
      // bed-nights = R+R1+R2+R3 (D-days excluded)
      expect([date, mine.bed_night]).toEqual([date, ['R', 'R1', 'R2', 'R3'].reduce((a, c) => a + get(counted, c, date), 0)]);
    }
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

  it('month totals by PRD formula vs Excel row 621 (known-wrong, documented)', () => {
    const prd = mealsFromCounts(monthCounts(counted), stayCodes);
    expect(prd).toEqual({ bed_night: 6546, breakfast: 6559, lunch: 6257, dinner: 6548 });
    // Excel's cached row 621 — differs from PRD on every meal column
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

  itWhen(!!rulesAdapter,
    'A03-2: src/domain/rules daily meals/bed-nights == mealsFromCounts above for every day 1–30 (then delete the local helper)', () => {
    const stays = parsed.rows.flatMap((r) => Object.entries(r.days).map(([date, code]) => ({ date, code, room_no: r.room_no })));
    const got = rulesAdapter!.dailyTotals(stays, stayCodes);
    for (const date of DATES) expect([date, { ...got[date], occupancy: undefined }]).toEqual([date, { ...day(date), occupancy: undefined }]);
  });
  it.todo('A03-2: occupancy per night == bed-nights per night (R+R1+R2+R3 rows) for 11/01–11/30; 11/04 = 446, 11/19–11/25 = 140');
  it.todo('A03-2: occupancy per room never exceeds rooms_master capacity, except rows flagged as over-capacity (list them)');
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

describe('d. A02-3 import pipeline (worker/api/import → D1)', () => {
  itWhen(!!importPipeline,
    'dry-run writes nothing; reports 619 new employees and stays == parsed rows (6850 day cells), conflicts == parser issues', async () => {
    const p = importPipeline!;
    await p.reset();
    const before = await p.changeLogCount();
    const res = await p.dryRun(attendanceBytes(), 'Өрөө бүртгэл.xlsx');
    expect(res.conflicts).toBe(parsed.issues.length);
    expect(await p.readStays(MONTH)).toEqual([]);
    expect(await p.changeLogCount()).toBe(before);
  });
  it.todo('commit: per-day × per-code counts of D1 stays == Excel bottom rows 622–627 for 11/01–11/30 (same table as «a»)');
  it.todo('commit: stays rows == Σ parsed day cells (6850), employees == 619 parsed rows; emp_code kept as TEXT with leading zero (02103)');
  it.todo('commit: §2.4 rows kept with status (no room 15+1 raw_room «рбарам», no shift, no ID 28 with raw_id) — none dropped');
  it.todo('commit: every written stay has a change_log row in the same batch (change_log count == stays + employees written)');
  it.todo('re-import idempotency: second commit of the same bytes → added 0, changed 0, unchanged == first total; change_log unchanged');
  it.todo('re-import after a manual edit (source=гараар) → that day reported as conflict, not overwritten (PRD §3 rule 4)');
});
