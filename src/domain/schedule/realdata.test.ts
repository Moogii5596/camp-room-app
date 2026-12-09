// Бодит файлаар тулгалт (AGENTS §3): docs/Өрөө бүртгэл.xlsx (ирц, 2026 November) + docs/ShiftChange.xlsx (11/11 in, 11/12 out).
// ID хэвшүүлэлт / ээлжийн код хэвшүүлэлт нь A02-2-ийнх (src/domain/import) — энд тестэд зориулсан хамгийн бага хувилбар.
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { StayPlanner, type DayStay } from './autofill';
import { scheduleMismatches } from './check';
import { departureForArrival, nextChangeDay, rotationAt, shiftsArrivingOn, shiftsDepartingOn, type ShiftSchedule } from './cycle';
import { addDays, eachDay } from './dates';

const SEED: ShiftSchedule[] = [
  { shift_code: 'A', anchor_in_date: '2026-11-04', cycle_days: 28, onsite_days: 14 },
  { shift_code: 'C', anchor_in_date: '2026-11-11', cycle_days: 28, onsite_days: 14 },
  { shift_code: 'D', anchor_in_date: '2026-11-18', cycle_days: 28, onsite_days: 14 },
  { shift_code: 'B', anchor_in_date: '2026-11-25', cycle_days: 28, onsite_days: 14 },
];
const sched = (c: string) => SEED.find((s) => s.shift_code === c);

const sheetRows = (file: string): unknown[][] => {
  const wb = XLSX.readFile(`${process.cwd()}/docs/${file}`); // vitest-ийг repo-гийн үндсээс ажиллуулна
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null, raw: true });
};
const str = (v: unknown) => (v == null ? '' : String(v).trim());
const normShift = (v: unknown) => str(v).toUpperCase().replace(/В/g, 'B');
const idKey = (v: unknown) => str(v).replace(/\D/g, '').replace(/^0+/, '');
const nameKey = (sur: unknown, name: unknown) => `${str(sur)}|${str(name)}`.toLowerCase();
const day = (d: number) => `2026-11-${String(d).padStart(2, '0')}`;

interface AttRow {
  rawShift: string;
  shift: string;
  key: string;
  codes: Map<string, string>;
}
const attendance: AttRow[] = sheetRows('Өрөө бүртгэл.xlsx')
  .slice(1)
  .filter((r) => str(r[2]) || str(r[3]) || str(r[4]))
  .map((r) => {
    const codes = new Map<string, string>();
    for (let d = 1; d <= 30; d++) {
      const c = str(r[5 + d]);
      if (c) codes.set(day(d), c);
    }
    return { rawShift: str(r[1]), shift: normShift(r[1]), key: idKey(r[2]) || nameKey(r[3], r[4]), codes };
  });

interface ScEvent {
  date: string;
  note: string;
}
const shiftChange = new Map<string, ScEvent[]>();
for (const r of sheetRows('ShiftChange.xlsx').slice(1)) {
  const note = str(r[8]).toUpperCase();
  if (!note) continue;
  const raw = str(r[9]);
  const date = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  const key = idKey(r[2]) || nameKey(r[3], r[4]);
  shiftChange.set(key, [...(shiftChange.get(key) ?? []), { date, note }]);
}

/** Ээлж (эх файлын бичлэгээр) бүрийн тухайн өдрийн кодын тоо — PRD §3-ын тоо ээлжээр */
const countOn = (shift: string, date: string, code: string) =>
  attendance.filter((r) => r.rawShift === shift && r.codes.get(date) === code).length;

/**
 * ShiftChange-д үйл явдалгүй, ирцийн файлд гараар засагдсан 5 ажилтан (давталтаар гарахгүй — гараар бүртгэнэ):
 * D 02104/02125/05311 — 11/12-нд D1 (out жагсаалтад алга); B 37124 — A-тай 11/04 ирж 11/18 хүртэл;
 * B 17166 — 11/10-нд кодгүй явсан.
 */
const KNOWN_MANUAL: Record<string, string[]> = {
  '2104': ['12:-≠D1'],
  '2125': ['12:-≠D1'],
  '5311': ['12:-≠D1'],
  '37124': ['12', '13', '14', '15', '16', '17', '18'].map((d) => `${d}:-≠R`),
  '17166': ['11:R≠-'],
};

describe('ирцийн файл ↔ хуваарь (PRD §3)', () => {
  it('файл уншигдсан', () => {
    expect(attendance.filter((r) => ['A', 'B', 'C', 'D'].includes(r.shift))).toHaveLength(585); // кирилл «В» 1 мөр орсон
    expect([...shiftChange.values()].flat()).toHaveLength(293); // PRD §2.7
  });

  it('PRD §3-ын баталгаажсан тоо: 11/4 128 R1, 11/5 126 D1, 11/11 113 R1, 11/12 101 D1 — хуваарийн ээлжтэй таарна', () => {
    expect(countOn('A', '2026-11-04', 'R1')).toBe(128);
    expect(shiftsArrivingOn(SEED, '2026-11-04')).toEqual(['A']);
    expect(countOn('D', '2026-11-05', 'D1')).toBe(126);
    expect(shiftsDepartingOn(SEED, '2026-11-05')).toEqual(['D']);
    expect(countOn('C', '2026-11-11', 'R1')).toBe(113);
    expect(shiftsArrivingOn(SEED, '2026-11-11')).toEqual(['C']);
    expect(countOn('B', '2026-11-12', 'D1')).toBe(101);
    expect(shiftsDepartingOn(SEED, '2026-11-12')).toEqual(['B']);
  });

  it('хуваарийн төсөөлөл: ээлжийн ихэнх нь цэвэр хуваариар (бусад нь overtime / ээлжийн бусаар / кемпт ирээгүй)', () => {
    // 11/01–11/17 (файлын «out» мэдээлэл 11/12 хүртэл, урьдчилсан R 11/25 хүртэл)
    const stats: Record<string, { rows: number; exact: number; empty: number }> = {};
    for (const r of attendance) {
      const s = sched(r.shift);
      if (!s) continue;
      const st = (stats[r.shift] ??= { rows: 0, exact: 0, empty: 0 });
      st.rows++;
      if (r.codes.size === 0) st.empty++;
      else if (scheduleMismatches(r.codes, s, '2026-11-01', '2026-11-17').length === 0) st.exact++;
    }
    expect(stats).toEqual({
      A: { rows: 160, exact: 122, empty: 6 },
      B: { rows: 128, exact: 96, empty: 3 },
      C: { rows: 129, exact: 105, empty: 16 },
      D: { rows: 168, exact: 126, empty: 12 },
    });
  });
});

describe('давталт: импортын төлөв (11/01–11/10) + ShiftChange үйл явдал → ирцийн файл (11/01–11/18)', () => {
  const asOf = '2026-11-10';
  const window = eachDay('2026-11-01', '2026-11-18');

  const replay = (r: AttRow, s: ShiftSchedule): DayStay[] => {
    const init: DayStay[] = [...r.codes]
      .filter(([d]) => d <= asOf)
      .map(([date, code]) => ({ date, code, source: 'импорт', planned: 0, room_no: '101', raw_room: null }));
    const p = new StayPlanner(init);
    // Апп дахь өмнөх төлөв: кемпт байгаа бол өөрийн явах өдрийн өмнөх өдөр хүртэл урьдчилсан R,
    // хуваарийн гадуур (өмнөх сунгалт) бол дараагийн ээлж солих өдөр хүртэл.
    const last = p.get(asOf);
    if (last && (last.code === 'R' || last.code.startsWith('R'))) {
      const rot = rotationAt(s, asOf);
      const until = rot ? addDays(rot.out_date, -1) : nextChangeDay(SEED, asOf)!;
      if (until > asOf) p.extend({ from: addDays(asOf, 1), until, source: 'импорт' });
    }
    const events = (shiftChange.get(r.key) ?? []).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (const e of events) {
      if (e.note.startsWith('R')) p.arrive({ date: e.date, code: e.note as 'R1', source: 'ээлж солилцоо', departure: departureForArrival(s, e.date) });
      else if (e.note.startsWith('D')) p.depart({ date: e.date, code: e.note as 'D1', source: 'ээлж солилцоо' });
      else if (e.note === 'OVERTIME') p.extend({ from: e.date, until: nextChangeDay(SEED, e.date)!, source: 'ээлж солилцоо' });
    }
    return p.snapshot();
  };

  it('A/B/C/D ажилтан бүрийн 11/01–11/18 код ирцийн файлтай таарна', () => {
    const mismatched: Array<{ shift: string; key: string; diff: string[] }> = [];
    let checked = 0;
    for (const r of attendance) {
      const s = sched(r.shift);
      if (!s) continue;
      checked++;
      const got = new Map(replay(r, s).map((x) => [x.date, x.code]));
      const diff = window.filter((d) => (got.get(d) ?? '') !== (r.codes.get(d) ?? '')).map((d) => `${d.slice(8)}:${got.get(d) ?? '-'}≠${r.codes.get(d) ?? '-'}`);
      if (diff.length) mismatched.push({ shift: r.shift, key: r.key, diff });
    }
    expect(checked).toBe(585);
    expect(Object.fromEntries(mismatched.map((m) => [m.key, m.diff]))).toEqual(KNOWN_MANUAL);
  });

  it('өдрийн нийт: R1/R/D1 тоо 11/11, 11/12, 11/18 файлтай ижил (гараарх 5-аас бусад)', () => {
    const totals = (pick: (r: AttRow) => Map<string, string>) => {
      const t: Record<string, Record<string, number>> = {};
      for (const r of attendance) {
        if (!sched(r.shift) || KNOWN_MANUAL[r.key]) continue;
        const m = pick(r);
        for (const d of ['2026-11-11', '2026-11-12', '2026-11-18']) {
          const c = m.get(d);
          if (c) (t[d] ??= {})[c] = ((t[d] ??= {})[c] ?? 0) + 1;
        }
      }
      return t;
    };
    const fromFile = totals((r) => r.codes);
    const fromApp = totals((r) => new Map(replay(r, sched(r.shift)!).map((x) => [x.date, x.code])));
    expect(fromApp).toEqual(fromFile);
  });
});
