// Seed values read straight from worker/migrations/0002_seed.sql, so tests track the migration instead of
// hard-coding PRD tables. Only the tiny subset of SQL used by the seed (INSERT ... VALUES (...), (...);) is parsed.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const SEED_SQL_PATH = resolve(process.cwd(), 'worker/migrations/0002_seed.sql');

type SqlValue = string | number | null;

/** Split `(a, 'b (c)', 1), (...)` into tuples; quotes may contain parentheses and commas ('' = escaped quote). */
function parseTuples(values: string): SqlValue[][] {
  const tuples: SqlValue[][] = [];
  let i = 0;
  while (i < values.length) {
    if (values[i] !== '(') { i++; continue; }
    i++;
    const tuple: SqlValue[] = [];
    let tok = '';
    let quoted = false;
    const push = () => {
      const t = tok.trim();
      if (quoted) tuple.push(tok);
      else if (/^null$/i.test(t)) tuple.push(null);
      else tuple.push(Number.isNaN(Number(t)) ? t : Number(t));
      tok = '';
      quoted = false;
    };
    while (i < values.length && values[i] !== ')') {
      const ch = values[i];
      if (ch === "'") {
        quoted = true;
        tok = '';
        i++;
        while (i < values.length) {
          if (values[i] === "'" && values[i + 1] === "'") { tok += "'"; i += 2; continue; }
          if (values[i] === "'") { i++; break; }
          tok += values[i++];
        }
        continue;
      }
      if (ch === ',') { push(); i++; continue; }
      if (!quoted) tok += ch;
      i++;
    }
    push();
    i++;
    tuples.push(tuple);
  }
  return tuples;
}

/** Rows of every `INSERT INTO <table> (cols) VALUES ...;` statement for the table, as column → value objects. */
export function seedRows(table: string, sql = readFileSync(SEED_SQL_PATH, 'utf8')): Array<Record<string, SqlValue>> {
  const body = sql.replace(/--[^\n]*/g, '');
  const re = new RegExp(`INSERT\\s+INTO\\s+${table}\\s*\\(([^)]*)\\)\\s*VALUES([\\s\\S]*?\\));`, 'gi');
  const out: Array<Record<string, SqlValue>> = [];
  for (const m of body.matchAll(re)) {
    const cols = m[1].split(',').map((c) => c.trim());
    for (const t of parseTuples(m[2])) {
      if (t.length !== cols.length) throw new Error(`seed ${table}: ${t.length} values for ${cols.length} columns`);
      out.push(Object.fromEntries(cols.map((c, k) => [c, t[k]])));
    }
  }
  return out;
}

export interface SeedStayCode {
  code: string;
  label: string;
  breakfast: 0 | 1;
  lunch: 0 | 1;
  dinner: 0 | 1;
  bed_night: 0 | 1;
}

export interface SeedShiftSchedule {
  shift_code: string;
  anchor_in_date: string;
  cycle_days: number;
  onsite_days: number;
  pair_code: string | null;
}

const flag = (v: SqlValue): 0 | 1 => (v === 1 ? 1 : 0);

/** Fail loudly if the seed is reformatted (e.g. `INSERT OR IGNORE`) and the tiny parser stops matching. */
function nonEmpty<T>(table: string, rows: T[]): T[] {
  if (rows.length === 0) throw new Error(`seed ${table}: no rows parsed from ${SEED_SQL_PATH} — parser out of date?`);
  return rows;
}

export function seedStayCodes(): SeedStayCode[] {
  return nonEmpty('stay_codes', seedRows('stay_codes')).map((r) => ({
    code: String(r.code), label: String(r.label),
    breakfast: flag(r.breakfast), lunch: flag(r.lunch), dinner: flag(r.dinner), bed_night: flag(r.bed_night),
  }));
}

export function seedShiftSchedule(): SeedShiftSchedule[] {
  return nonEmpty('shift_schedule', seedRows('shift_schedule')).map((r) => ({
    shift_code: String(r.shift_code), anchor_in_date: String(r.anchor_in_date),
    cycle_days: Number(r.cycle_days), onsite_days: Number(r.onsite_days),
    pair_code: r.pair_code == null ? null : String(r.pair_code),
  }));
}

export interface SeedRoom {
  room_no: string;
  block_no: number;
  room_type: string | null;
  room_size: number;
  allowed_shifts: string | null;
  occupant_kind: string;
  company: string | null;
  is_new_hire_room: 0 | 1;
}

export function seedRooms(): SeedRoom[] {
  return nonEmpty('rooms', seedRows('rooms')).map((r) => ({
    room_no: String(r.room_no), block_no: Number(r.block_no), room_type: r.room_type == null ? null : String(r.room_type),
    room_size: Number(r.room_size), allowed_shifts: r.allowed_shifts == null ? null : String(r.allowed_shifts),
    occupant_kind: String(r.occupant_kind), company: r.company == null ? null : String(r.company), is_new_hire_room: flag(r.is_new_hire_room),
  }));
}
