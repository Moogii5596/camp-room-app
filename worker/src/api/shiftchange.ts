// A06-2: POST /api/import/overtime-decisions, /api/import/drivers, GET /api/shift-day (PRD §2.9, §3, §6.2).
// Дүрэм нь src/domain/rules (planOvertimeDecision, overtimeWindow, planDrivers, nightOccupancy) — энд зөвхөн
// унших (цөөн batch), шалгах, Tx-ээр нэг db.batch()-аар бичих.
import {
  nightOccupancy,
  overtimeLeaveDay,
  overtimeWindow,
  planDrivers,
  planOvertimeDecision,
  type Occupant,
} from '../../../src/domain/rules';
import {
  addDays,
  isArrivalCode,
  isDepartureCode,
  isOnsiteCode,
  shiftsArrivingOn,
  shiftsDepartingOn,
  ubToday,
} from '../../../src/domain/schedule';
import { SHIFT_CHANGE_SOURCE } from '../../../src/domain/shiftchange';
import type {
  DriversRequest,
  EmployeeDto,
  OvertimeDecisionsRequest,
  OvertimeDecisionsResponse,
  ShiftDayResponse,
  WriteResult,
} from '../../../src/domain/types/api';
import type { EmployeeRow, IsoDate, NewEmployee, RoomRow, ShiftScheduleRow, StayRow } from '../../../src/domain/types/db';
import { driverTypeDto, employeeDto, employeeLabel, type DriverTypeWithId } from './data';
import { ConflictError, deviceOf, invalid, q, reqDate, reqInt } from './http';
import type { RouteDef } from './router';
import { chunkJson, stayOpsToWrites, Tx, type StayWrite } from './write';

/** Шийдвэрийн өдрөөс өмнө/хойш унших stays-ийн хүрээ (импорттой ижил) */
const RANGE_BEFORE = 45;
const RANGE_AFTER = 60;
/** Самбарт сунгалтыг хайх хугацаа (shift_changes overtime) */
const OVERTIME_LOOKBACK = 60;
const MAX_DECISIONS = 500;
/** Гараар заасан сунгалтын дээд хугацаа (until ≤ өнөөдөр + 35) */
const MAX_EXTEND_DAYS = 35;
const MAX_DRIVERS_PER_TYPE = 50;
/** Жолоочийн ээлжийн код (shift_codes-д байх ёстой; PRD §3 «Автобусны жолооч») */
const BUS_SHIFT_CODE = 'BUS';

const NEXT_ID_SQL = (t: string) =>
  `max(coalesce((SELECT max(id) FROM ${t}), 0), coalesce((SELECT seq FROM sqlite_sequence WHERE name = '${t}'), 0)) + 1`;

const rows = <T>(r: D1Result) => r.results as unknown as T[];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

type StayDay = Pick<StayRow, 'employee_id' | 'date' | 'room_no' | 'raw_room' | 'code' | 'source' | 'planned'>;
const STAY_COLS = 'employee_id, date, room_no, raw_room, code, source, planned';

function groupStays(list: readonly StayDay[]) {
  const m = new Map<number, StayDay[]>();
  for (const s of list) m.set(s.employee_id, [...(m.get(s.employee_id) ?? []), s]);
  return m;
}

// ───────── POST /api/import/overtime-decisions ─────────

interface Decision {
  employee_id: number;
  decision: 'extend' | 'leave';
  until?: IsoDate;
  /** Зөвхөн leave: D1 өдөр (байхгүй бол leaveDateDefault) */
  date?: IsoDate;
}

export function parseDecisions(v: unknown, today: IsoDate): Decision[] {
  if (!Array.isArray(v) || !v.length) throw invalid('decisions: дор хаяж нэг шийдвэр өгнө үү.');
  if (v.length > MAX_DECISIONS) throw invalid(`decisions: ${MAX_DECISIONS}-аас ихгүй.`);
  const seen = new Set<number>();
  const maxUntil = addDays(today, MAX_EXTEND_DAYS);
  return v.map((d, i) => {
    if (!isObj(d)) throw invalid(`decisions[${i}]: объект байх ёстой.`);
    const employee_id = reqInt(d.employee_id, `decisions[${i}].employee_id`, 1);
    if (seen.has(employee_id)) throw invalid(`decisions[${i}]: ажилтан #${employee_id} давхардсан.`);
    seen.add(employee_id);
    if (d.decision !== 'extend' && d.decision !== 'leave') throw invalid(`decisions[${i}].decision: 'extend' эсвэл 'leave'.`);
    let until: IsoDate | undefined;
    if (d.until !== undefined && d.until !== null) {
      if (d.decision !== 'extend') throw invalid(`decisions[${i}].until: зөвхөн сунгахад (extend).`);
      until = reqDate(d.until, `decisions[${i}].until`);
      if (until < today) throw invalid(`decisions[${i}].until: ${until} нь өнөөдрөөс (${today}) өмнө байна.`);
      if (until > maxUntil) throw invalid(`decisions[${i}].until: ${MAX_EXTEND_DAYS} хоногоос ихгүй (${maxUntil} хүртэл).`);
    }
    let date: IsoDate | undefined;
    if (d.date !== undefined && d.date !== null) {
      if (d.decision !== 'leave') throw invalid(`decisions[${i}].date: зөвхөн буухад (leave).`);
      date = reqDate(d.date, `decisions[${i}].date`);
      if (date > maxUntil) throw invalid(`decisions[${i}].date: ${MAX_EXTEND_DAYS} хоногоос ихгүй (${maxUntil} хүртэл).`);
    }
    return { employee_id, decision: d.decision, until, date };
  });
}

/** Явах огноо (leave.date) сунгасан өдрөөс (since) хойш байх ёстой; since байхгүй бол доод хязгааргүй. */
export function checkLeaveDate(date: IsoDate, since: IsoDate | null, i: number) {
  if (since && date <= since)
    throw invalid(`decisions[${i}].date: ${date} нь сунгасан өдрөөс (${since}) хойш байх ёстой.`, { since });
}

export interface LeaveOut {
  date: IsoDate;
  shift_code: string | null;
}

/**
 * «Буух» шийдвэрийн default D1 (api.ts `OvertimeDecisionsRequest.decisions[].date`, `leave_date_default`):
 * 1) тухайн ShiftChange импортын kind='out' мөрүүдээс ажилтны ээлжийн кодтой ижил мөрүүдийн MIN(date);
 * 2) байхгүй бол аливаа 'out' мөрийн MIN(date); 3) байхгүй бол overtimeLeaveDay(stays, today).
 */
export function leaveDateDefault(input: {
  outs: readonly LeaveOut[];
  shift_code: string | null;
  stays: readonly StayDay[];
  today: IsoDate;
}): IsoDate {
  const minDate = (xs: readonly LeaveOut[]): IsoDate | undefined => xs.map((o) => o.date).sort()[0];
  const same = input.shift_code ? minDate(input.outs.filter((o) => o.shift_code === input.shift_code)) : undefined;
  return same ?? minDate(input.outs) ?? overtimeLeaveDay(input.stays, input.today);
}

/**
 * Ажилтан бүрийн since (хамгийн сүүлийн shift_changes 'overtime' огноо) ба шийдвэрийг асуусан импорт: since-ээс
 * хойших огноотой shift_changes мөртэй, буцаагдаагүй хамгийн сүүлийн ShiftChange импорт. ?1 = ажилтны id-ууд (JSON).
 */
const LEAVE_CTX_CTE = `WITH ot AS (
    SELECT employee_id, max(date) AS since FROM shift_changes
    WHERE kind = 'overtime' AND employee_id IN (SELECT value FROM json_each(?1)) GROUP BY employee_id),
  x AS (
    SELECT ot.employee_id, ot.since, (
      SELECT max(sc.import_id) FROM shift_changes sc JOIN imports i ON i.id = sc.import_id
      WHERE i.file_kind = 'shift_change' AND sc.date > ot.since
        AND NOT EXISTS (SELECT 1 FROM change_log c WHERE c.action = 'undo' AND c.undo_of = 'import:' || i.id)
    ) AS import_id FROM ot)`;

type LeaveCtxRow = { employee_id: number; since: IsoDate; import_id: number | null };
type LeaveOutRow = LeaveOut & { import_id: number };

/** leave default-д хэрэгтэй 2 query (db.batch-д нэмнэ) */
function leaveCtxStatements(db: D1Database, idsJson: string) {
  return [
    db.prepare(`${LEAVE_CTX_CTE} SELECT employee_id, since, import_id FROM x`).bind(idsJson),
    db
      .prepare(
        `${LEAVE_CTX_CTE} SELECT DISTINCT sc.import_id, sc.date, sc.shift_code FROM shift_changes sc
         WHERE sc.kind = 'out' AND sc.import_id IN (SELECT import_id FROM x WHERE import_id IS NOT NULL)`,
      )
      .bind(idsJson),
  ];
}

function leaveCtx(ctxR: D1Result, outR: D1Result) {
  const ctx = new Map(rows<LeaveCtxRow>(ctxR).map((r) => [r.employee_id, r]));
  const outsByImport = new Map<number, LeaveOut[]>();
  for (const o of rows<LeaveOutRow>(outR)) outsByImport.set(o.import_id, [...(outsByImport.get(o.import_id) ?? []), o]);
  return {
    since: (id: number) => ctx.get(id)?.since ?? null,
    outs: (id: number): LeaveOut[] => {
      const imp = ctx.get(id)?.import_id;
      return imp == null ? [] : (outsByImport.get(imp) ?? []);
    },
  };
}

/**
 * pending_overtime_decisions[]-д leave_date_default нэмнэ (imports.ts commit — бичсэний дараа дуудна, тэгвэл
 * overtime-decisions-ийн default-той ЯГ ижил өгөгдлөөр тооцно).
 */
export async function withLeaveDefaults<T extends { employee_id: number }>(
  db: D1Database,
  pending: readonly T[],
  today: IsoDate = ubToday(),
): Promise<Array<T & { leave_date_default: IsoDate }>> {
  if (!pending.length) return [];
  const ids = JSON.stringify(pending.map((p) => p.employee_id));
  const [ctxR, outR, empR, staysR] = await db.batch([
    ...leaveCtxStatements(db, ids),
    db.prepare('SELECT id, shift_code FROM employees WHERE id IN (SELECT value FROM json_each(?1))').bind(ids),
    db
      .prepare(`SELECT ${STAY_COLS} FROM stays WHERE employee_id IN (SELECT value FROM json_each(?1)) AND date BETWEEN ?2 AND ?3`)
      .bind(ids, today, addDays(today, RANGE_AFTER)),
  ]);
  const lc = leaveCtx(ctxR, outR);
  const shift = new Map(rows<{ id: number; shift_code: string | null }>(empR).map((e) => [e.id, e.shift_code]));
  const staysBy = groupStays(rows<StayDay>(staysR));
  return pending.map((p) => ({
    ...p,
    leave_date_default: leaveDateDefault({
      outs: lc.outs(p.employee_id),
      shift_code: shift.get(p.employee_id) ?? null,
      stays: staysBy.get(p.employee_id) ?? [],
      today,
    }),
  }));
}

/**
 * Сунгах / буух шийдвэр (шийдвэрийн өдөр = ubToday()). Ажилтан өнөөдөр эсвэл өчигдөр кемпт (R, R1–R3) байх ёстой —
 * эс бөгөөс бүх хүсэлт 400. extend: planOvertimeDecision (өнөөдөр «ээлж солилцоо», R/D1 «автомат») + shift_changes
 * 'overtime' (дараагийн импорт дахин асууна). leave: D1 = decisions[].date эсвэл leaveDateDefault (импортын
 * төлөвлөсөн явах өдөр → overtimeLeaveDay) + shift_changes 'out' тэр өдрөөр; D1-ээс хойших автомат R-ийг хасна,
 * гараар зассан өдрийг дарахгүй (guardManual). Апп-ын шийдвэр тул shift_changes.import_id = NULL.
 */
async function overtimeDecisions(db: D1Database, body: Partial<OvertimeDecisionsRequest>) {
  const device = deviceOf(body);
  const today = ubToday();
  const decisions = parseDecisions(body.decisions, today);
  const ids = JSON.stringify(decisions.map((d) => d.employee_id));
  const yesterday = addDays(today, -1);
  const [schedR, empR, idR, ctxR, outR] = await db.batch([
    db.prepare('SELECT * FROM shift_schedule ORDER BY anchor_in_date'),
    db.prepare('SELECT id, surname, name, shift_code FROM employees WHERE id IN (SELECT value FROM json_each(?1))').bind(ids),
    db.prepare(`SELECT ${NEXT_ID_SQL('shift_changes')} AS id`),
    ...leaveCtxStatements(db, ids),
  ]);
  const schedules = rows<ShiftScheduleRow>(schedR);
  const emps = new Map(rows<Pick<EmployeeRow, 'id' | 'surname' | 'name' | 'shift_code'>>(empR).map((e) => [e.id, e]));
  const missing = decisions.filter((d) => !emps.has(d.employee_id)).map((d) => d.employee_id);
  if (missing.length) throw invalid(`Ажилтан олдсонгүй: ${missing.map((id) => `#${id}`).join(', ')}.`);
  const lc = leaveCtx(ctxR, outR);
  decisions.forEach((d, i) => d.date && checkLeaveDate(d.date, lc.since(d.employee_id), i));

  // until/date ≤ today+35 < RANGE_AFTER → сунгалт/D1-ийн бүх өдөр уншсан хүрээнд (гараар зассан өдрийг харна).
  // Явах огноо өнгөрсөнд байж болно → доод хязгаарыг түүний өмнөх өдөр хүртэл (өрөөг өмнөх өдрөөс авна).
  const lo = [addDays(today, -RANGE_BEFORE), ...decisions.flatMap((d) => (d.date ? [addDays(d.date, -1)] : []))].sort()[0];
  const { results: stayRows } = await db
    .prepare(`SELECT ${STAY_COLS} FROM stays WHERE employee_id IN (SELECT value FROM json_each(?1)) AND date BETWEEN ?2 AND ?3`)
    .bind(ids, lo, addDays(today, RANGE_AFTER))
    .all<StayDay>();
  const staysBy = groupStays(stayRows);
  const notOnsite = decisions.filter(
    (d) => !(staysBy.get(d.employee_id) ?? []).some((s) => (s.date === today || s.date === yesterday) && isOnsiteCode(s.code)),
  );
  if (notOnsite.length)
    throw invalid(
      `Өнөөдөр/өчигдөр кемпт бүртгэлгүй ажилтан: ${notOnsite.map((d) => employeeLabel({ emp_code: null, ...emps.get(d.employee_id)! })).join(', ')}.`,
      { employee_ids: notOnsite.map((d) => d.employee_id) },
    );
  let nextSc = rows<{ id: number }>(idR)[0].id;

  const tx = new Tx(db, { device, source: 'app' });
  const writes: StayWrite[] = [];
  let skipped = 0;
  const skippedBy: NonNullable<OvertimeDecisionsResponse['skipped']> = [];
  const events: Array<{ id: number; date: IsoDate; kind: 'overtime' | 'out'; employee_id: number; shift_code: string | null; note: string; import_id: null }> = [];
  for (const d of decisions) {
    const stays = staysBy.get(d.employee_id) ?? [];
    const emp = emps.get(d.employee_id)!;
    const date =
      d.decision === 'leave'
        ? (d.date ?? leaveDateDefault({ outs: lc.outs(d.employee_id), shift_code: emp.shift_code, stays, today }))
        : today;
    // шийдвэрийн өдөр «ээлж солилцоо», бөглөсөн R / төлөвлөсөн D1 «автомат»; гараар зассан өдрийг дарахгүй, тоолно
    const plan = planOvertimeDecision(stays, {
      decision: d.decision,
      date,
      until: d.until,
      today,
      schedules,
      source: SHIFT_CHANGE_SOURCE,
    });
    skipped += plan.skipped.length;
    // Гараар зассан өдрийг дарахгүй — 400 биш, хариунд буцааж UI анхааруулна (хэрэглэгч 2026-12-09, A00)
    if (plan.skipped.length)
      skippedBy.push({
        employee_id: d.employee_id,
        label: employeeLabel({ emp_code: null, ...emp }),
        days: plan.skipped.map((s) => ({ date: s.date, code: s.existing.code })),
      });
    writes.push(...stayOpsToWrites(d.employee_id, plan.ops));
    events.push({
      id: nextSc++,
      date,
      kind: d.decision === 'extend' ? 'overtime' : 'out',
      employee_id: d.employee_id,
      shift_code: emp.shift_code,
      note: d.decision === 'extend' ? 'OVERTIME' : 'D1',
      import_id: null,
    });
  }
  insertShiftChanges(tx, events);
  tx.stays(writes, 'per_day', undefined, true);
  const { change_ids, updated_at } = await tx.commit();
  return { ok: true, change_ids, updated_at, skipped_days: skipped, skipped: skippedBy } satisfies OvertimeDecisionsResponse;
}

/** Explicit id (employees / shift_changes) зэрэг бичилттэй давхцвал нэг удаа дахин уншиж оролдоно (imports.ts-тэй ижил). */
async function withIdRetry<T>(run: () => Promise<T>): Promise<T> {
  const isIdRace = (e: unknown) => /UNIQUE constraint failed|PRIMARY KEY/i.test(String((e as Error)?.message ?? e));
  try {
    return await run();
  } catch (e) {
    if (!isIdRace(e)) throw e;
  }
  try {
    return await run();
  } catch (e) {
    if (isIdRace(e)) throw new ConflictError([], 'Өөр бичилт зэрэг хийгдэж байна — дахин оролдоно уу.');
    throw e;
  }
}

function insertShiftChanges(
  tx: Tx,
  events: Array<{ id: number; date: IsoDate; kind: string; employee_id: number; shift_code: string | null; note: string; import_id: number | null }>,
) {
  if (!events.length) return;
  for (const chunk of chunkJson(events)) {
    tx.sql(
      `INSERT INTO shift_changes (id, date, kind, employee_id, shift_code, note, import_id, updated_at)
       SELECT j.value->>'id', j.value->>'date', j.value->>'kind', j.value->>'employee_id', j.value->>'shift_code', j.value->>'note',
              j.value->>'import_id', ?1 FROM json_each(?2) AS j`,
      tx.now,
      chunk,
    );
  }
  tx.log(
    ...events.map((e) => ({
      action: 'shift_changes.insert',
      employee_id: e.employee_id,
      row_key: String(e.id),
      date: e.date,
      new_value: JSON.stringify({ ...e, updated_at: tx.now }),
    })),
  );
}

// ───────── POST /api/import/drivers ─────────

const EMP_COLS = ['emp_code', 'raw_id', 'surname', 'name', 'job_position', 'shift_code', 'phone', 'department', 'active'] as const;

function parseCounts(v: unknown): Array<{ driver_type_id: number; count: number }> {
  if (!Array.isArray(v)) throw invalid('counts: жагсаалт байх ёстой.');
  return v.map((c, i) => {
    if (!isObj(c)) throw invalid(`counts[${i}]: объект байх ёстой.`);
    return {
      driver_type_id: reqInt(c.driver_type_id, `counts[${i}].driver_type_id`, 1),
      count: reqInt(c.count, `counts[${i}].count`, 0, MAX_DRIVERS_PER_TYPE),
    };
  });
}

async function drivers(db: D1Database, body: Partial<DriversRequest>) {
  const device = deviceOf(body);
  const date = reqDate(body.date, 'date');
  const counts = parseCounts(body.counts);
  const candidates = `SELECT id FROM employees WHERE shift_code = ?1 OR shift_code IS NULL`;
  const [dtR, busR, empR, staysR, idR] = await db.batch([
    db.prepare('SELECT rowid AS id, * FROM driver_types ORDER BY rowid'),
    db.prepare('SELECT code FROM shift_codes WHERE code = ?1').bind(BUS_SHIFT_CODE),
    db.prepare(`SELECT id, name, surname, shift_code, active FROM employees WHERE id IN (${candidates})`).bind(BUS_SHIFT_CODE),
    db
      .prepare(`SELECT ${STAY_COLS} FROM stays WHERE employee_id IN (${candidates}) AND date BETWEEN ?2 AND ?3`)
      .bind(BUS_SHIFT_CODE, addDays(date, -RANGE_BEFORE), addDays(date, RANGE_AFTER)),
    db.prepare(`SELECT ${NEXT_ID_SQL('employees')} AS id`),
  ]);
  if (!busR.results.length) throw invalid(`Жолоочийн ээлжийн код «${BUS_SHIFT_CODE}» тохиргоонд (shift_codes) алга.`);
  const types = rows<DriverTypeWithId>(dtR);
  const typeById = new Map(types.map((t) => [t.id, t]));
  const planCounts = counts.map((c, i) => {
    const t = typeById.get(c.driver_type_id);
    if (!t) throw invalid(`counts[${i}].driver_type_id: жолоочийн төрөл #${c.driver_type_id} олдсонгүй.`);
    if (!t.active && c.count > 0) throw invalid(`counts[${i}]: «${t.label}» идэвхгүй төрөл.`);
    return { code: t.code, count: c.count };
  });

  const plan = planDrivers({
    date,
    driverTypes: types,
    counts: planCounts,
    existing: rows<Pick<EmployeeRow, 'id' | 'name' | 'surname' | 'shift_code' | 'active'>>(empR),
    stays: rows<StayDay>(staysR),
    busShiftCode: BUS_SHIFT_CODE,
  });

  const tx = new Tx(db, { device, source: 'app' });
  let nextEmp = rows<{ id: number }>(idR)[0].id;
  const keyToId = new Map<string, number>();
  const created = plan.new_employees.map((n) => {
    const id = nextEmp++;
    keyToId.set(n.key, id);
    return { id, employee: n.employee };
  });
  insertEmployees(tx, created);
  if (plan.reactivate_ids.length) {
    tx.sql(
      `UPDATE employees SET active = 1, updated_at = ?1 WHERE id IN (SELECT value FROM json_each(?2))`,
      tx.now,
      JSON.stringify(plan.reactivate_ids),
    );
    tx.log(...plan.reactivate_ids.map((id) => ({ action: 'employee.update', employee_id: id, field: 'active', old_value: '0', new_value: '1' })));
  }
  let skipped = 0;
  const writes: StayWrite[] = [];
  for (const { ref, plan: p } of plan.per_employee) {
    skipped += p.skipped.length;
    writes.push(...stayOpsToWrites(ref.employee_id ?? keyToId.get(ref.new_key!)!, p.ops));
  }
  for (const r of plan.removals) writes.push(...stayOpsToWrites(r.employee_id, r.plan.ops));
  tx.stays(writes, 'per_day', undefined, true);
  const { change_ids, updated_at } = await tx.commit();
  return { ok: true, change_ids, updated_at, skipped_days: skipped } satisfies WriteResult & { skipped_days: number };
}

function insertEmployees(tx: Tx, list: Array<{ id: number; employee: NewEmployee }>) {
  if (!list.length) return;
  const data = list.map(({ id, employee }) => ({ id, ...Object.fromEntries(EMP_COLS.map((c) => [c, employee[c] ?? null])) }));
  for (const chunk of chunkJson(data)) {
    tx.sql(
      `INSERT INTO employees (id, ${EMP_COLS.join(', ')}, updated_at)
       SELECT j.value->>'id', ${EMP_COLS.map((c) => `j.value->>'${c}'`).join(', ')}, ?1 FROM json_each(?2) AS j`,
      tx.now,
      chunk,
    );
  }
  tx.log(...data.map((r) => ({ action: 'employee.create', employee_id: r.id, new_value: JSON.stringify({ ...r, updated_at: tx.now }) })));
}

// ───────── GET /api/shift-day ─────────

type DayRow = EmployeeRow & { s_code: string; s_room: string | null };
const DAY_SQL = `SELECT e.*, s.code AS s_code, s.room_no AS s_room FROM stays s JOIN employees e ON e.id = s.employee_id WHERE s.date = ?1`;

const byRoomName = (a: EmployeeDto, b: EmployeeDto) =>
  (a.current_room_no ?? '￿').localeCompare(b.current_room_no ?? '￿', 'en', { numeric: true }) ||
  `${a.surname} ${a.name}`.localeCompare(`${b.surname} ${b.name}`) ||
  a.id - b.id;

async function shiftDay(db: D1Database, date: IsoDate): Promise<ShiftDayResponse> {
  const tomorrow = addDays(date, 1);
  // 1-р batch: тохиргоо + өнөөдөр/маргаашийн stays + сунгалт
  const [schedR, dtR, roomR, todayR, tomR, otR, inR] = await db.batch([
    db.prepare('SELECT * FROM shift_schedule ORDER BY anchor_in_date'),
    db.prepare('SELECT rowid AS id, * FROM driver_types ORDER BY rowid'),
    db.prepare('SELECT room_no, room_size, active FROM rooms'),
    db.prepare(DAY_SQL).bind(date),
    db.prepare(DAY_SQL).bind(tomorrow),
    db
      .prepare("SELECT employee_id, max(date) AS date FROM shift_changes WHERE kind = 'overtime' AND date BETWEEN ?1 AND ?2 GROUP BY employee_id")
      .bind(addDays(date, -OVERTIME_LOOKBACK), date),
    db.prepare("SELECT 1 FROM shift_changes WHERE kind = 'in' AND date = ?1 LIMIT 1").bind(date),
  ]);
  const schedules = rows<ShiftScheduleRow>(schedR);
  const today = rows<DayRow>(todayR);
  const tom = rows<DayRow>(tomR);
  const todayBy = new Map(today.map((r) => [r.id, r]));
  const tomBy = new Map(tom.map((r) => [r.id, r]));
  const dto = (r: EmployeeRow, room: string | null): EmployeeDto => employeeDto({ ...r, current_room_no: room });
  const roomToday = (id: number) => todayBy.get(id)?.s_room ?? null;

  // 2-р query (хуваарь хэрэгтэй): хуваариараа өнөөдөр ирэх ээлжийн, өнөөдөр stays-гүй идэвхтэй ажилтнууд.
  // Тэр өдрийн ээлж солилцооны файл (shift_changes 'in') орсон бол файл л эх сурвалж — файлд байхгүй нь ирэхгүй.
  const arrivingShifts = inR.results.length ? [] : shiftsArrivingOn(schedules, date);
  const scheduledNoStay = arrivingShifts.length
    ? (
        await db
          .prepare(
            `SELECT e.* FROM employees e WHERE e.active = 1 AND e.shift_code IN (SELECT value FROM json_each(?1))
             AND NOT EXISTS (SELECT 1 FROM stays s WHERE s.employee_id = e.id AND s.date = ?2)`,
          )
          .bind(JSON.stringify(arrivingShifts), date)
          .all<EmployeeRow>()
      ).results
    : [];

  const arriving_today = [
    ...today.filter((r) => isArrivalCode(r.s_code)).map((r) => dto(r, r.s_room)),
    ...scheduledNoStay.map((e) => dto(e, null)),
  ].sort(byRoomName);

  // Маргааш явах: маргааш D-код + маргааш хуваариараа явах ээлжийн өнөөдөр кемпт (маргааш R биш) хүмүүс
  const departingShifts = new Set(shiftsDepartingOn(schedules, tomorrow));
  const leaving = new Map<number, EmployeeDto>();
  for (const r of tom) if (isDepartureCode(r.s_code)) leaving.set(r.id, dto(r, roomToday(r.id) ?? r.s_room));
  for (const r of today) {
    if (leaving.has(r.id) || !isOnsiteCode(r.s_code) || !r.shift_code || !departingShifts.has(r.shift_code)) continue;
    const t = tomBy.get(r.id);
    if (t && isOnsiteCode(t.s_code)) continue; // сунгасан / үлдэж байгаа
    leaving.set(r.id, dto(r, r.s_room));
  }

  // Сунгасан, шийдвэр хүлээж буй: сүүлийн OVERTIME-ийн хугацаа өнөөдрийг хамарсан, өнөөдөр кемпт
  const extended: EmployeeDto[] = [];
  for (const o of rows<{ employee_id: number; date: IsoDate }>(otR)) {
    const r = todayBy.get(o.employee_id);
    if (!r || !isOnsiteCode(r.s_code)) continue;
    const win = overtimeWindow(schedules, o.date);
    if (win && date > win.until) continue;
    extended.push(dto(r, r.s_room));
  }

  const types = rows<DriverTypeWithId>(dtR).filter((t) => t.active);
  const drivers = types.map((t) => ({
    driver_type: driverTypeDto(t),
    count: today.filter((r) => r.s_code === 'R1' && r.shift_code === BUS_SHIFT_CODE && r.s_room === t.room_no).length,
  }));

  const unassigned = today.filter((r) => r.s_room === null && isOnsiteCode(r.s_code)).map((r) => dto(r, null)).sort(byRoomName);

  // Чөлөөлөгдөх өрөө: маргаашийн шөнийн дүүргэлт өнөөдрийнхөөс бага
  // Өнөөдрийн шөнө: маргааш D1-ээр явах хүн тоологдохгүй (PRD §6.2). Маргаашийн дараах код энд уншигдаагүй → null.
  const tomCode = new Map(tom.map((r) => [r.id, r.s_code]));
  const occ = (list: DayRow[], d: IsoDate, next?: Map<number, string | null>) => {
    const m = new Map<string, Occupant[]>();
    for (const r of list) {
      if (!r.s_room) continue;
      m.set(r.s_room, [...(m.get(r.s_room) ?? []), { employee_id: r.id, shift_code: r.shift_code, code: r.s_code, next_code: next?.get(r.id) ?? null }]);
    }
    return new Map([...m].map(([room, os]) => [room, nightOccupancy(os, schedules, d)]));
  };
  const occToday = occ(today, date, tomCode);
  const occTom = occ(tom, tomorrow);
  const freed_rooms = rows<Pick<RoomRow, 'room_no' | 'room_size' | 'active'>>(roomR)
    .filter((r) => r.active && (occTom.get(r.room_no) ?? 0) < (occToday.get(r.room_no) ?? 0))
    .map((r) => ({ room_no: r.room_no, free_beds: Math.max(0, r.room_size - (occTom.get(r.room_no) ?? 0)) }))
    .filter((r) => r.free_beds > 0)
    .sort((a, b) => a.room_no.localeCompare(b.room_no, 'en', { numeric: true }));

  return {
    date,
    arriving_today,
    leaving_tomorrow: [...leaving.values()].sort(byRoomName),
    extended: extended.sort(byRoomName),
    drivers,
    unassigned,
    freed_rooms,
  };
}

export const routes: RouteDef[] = [
  {
    route: 'POST /api/import/overtime-decisions',
    handler: async (ctx) => {
      const body = await ctx.body<Partial<OvertimeDecisionsRequest>>();
      return withIdRetry(() => overtimeDecisions(ctx.db, body));
    },
  },
  {
    route: 'POST /api/import/drivers',
    handler: async (ctx) => {
      const body = await ctx.body<Partial<DriversRequest>>();
      return withIdRetry(() => drivers(ctx.db, body));
    },
  },
  {
    route: 'GET /api/shift-day',
    handler: async (ctx) => shiftDay(ctx.db, q.date(ctx.query, 'date') ?? ubToday()),
  },
];
