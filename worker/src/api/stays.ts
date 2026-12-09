// A04-2: stays — сарын харагдац, өдрийн код засах (PRD §6 #8), ээлжийн бусаар ирсэн/явсан (бөөнөөр, #6), өрөө солих (#5).
// Автомат бөглөлт/хасалт = src/domain/schedule (StayPlanner); гараар зассан өдрийг автомат дарахгүй.
import type {
  BulkArrivalRequest,
  BulkDepartureRequest,
  BulkMovementResponse,
  GetStaysResponse,
  MovementEmployee,
  MovementResult,
  RoomMoveRequest,
  RoomMoveResponse,
  SetStaysRequest,
  SetStaysResponse,
  StayDto,
} from '../../../src/domain/types/api';
import type { EmployeeRow, RoomRow, ShiftScheduleRow, StayCodeRow, StayRow } from '../../../src/domain/types/db';
import { nightOccupancy, stayTotals } from '../../../src/domain/rules';
import {
  addDays,
  isArrivalCode,
  isDepartureCode,
  monthRange,
  planArrival,
  planDeparture,
  type StayPlan,
} from '../../../src/domain/schedule';
import { normalizeStayCode } from '../../../src/domain/import/normalize';
import { employeeDto, stayDto, staleCheck, throwConflicts } from './data';
import { ApiError, deviceOf, invalid, optBool, reqDate, reqInt, reqMonth, reqString } from './http';
import { getEmployee } from './employees';
import { assertUsableRoom, occupantsStmt, type OccupantRow } from './rooms';
import type { RouteDef } from './router';
import { stayLogValue, Tx, stayOpsToWrites, type StayLogValue, type StayWrite } from './write';

const rows = <T>(r: D1Result) => r.results as unknown as T[];
const MANUAL = 'гараар' as const;

/** Хамгийн шинэ updated_at (мөр байхгүй бол null) — бөөн үйлдлийн зөрчил шалгахад */
export function latestRow(list: readonly Pick<StayRow, 'updated_at'>[]): { updated_at: string } | null {
  let best: string | null = null;
  for (const s of list) if (best === null || s.updated_at > best) best = s.updated_at;
  return best === null ? null : { updated_at: best };
}

const toStayDto = (employee_id: number, date: string, v: StayLogValue, updated_at: string): StayDto =>
  stayDto({ employee_id, date, ...v, updated_at });

// ── GET /api/employees/:id/stays?month ──

async function getStays(db: D1Database, id: number, sp: URLSearchParams): Promise<GetStaysResponse> {
  const month = reqMonth(sp.get('month') ?? undefined);
  const { from, to } = monthRange(month);
  const employee = await getEmployee(db, id);
  const [staysR, codesR] = await db.batch([
    db.prepare('SELECT * FROM stays WHERE employee_id = ?1 AND date BETWEEN ?2 AND ?3 ORDER BY date').bind(id, from, to),
    db.prepare('SELECT * FROM stay_codes ORDER BY rowid'),
  ]);
  const stays = rows<StayRow>(staysR);
  const t = stayTotals(
    stays.map((s) => s.code),
    rows<StayCodeRow>(codesR),
  );
  return { employee: employeeDto(employee), stays: stays.map(stayDto), totals: t };
}

// ── PUT /api/employees/:id/stays ──

async function setStays(db: D1Database, id: number, body: SetStaysRequest): Promise<SetStaysResponse> {
  if (!Array.isArray(body.days) || !body.days.length) throw invalid('days хоосон.');
  if (body.days.length > 62) throw invalid('days хэт олон (≤62).');
  const days = body.days.map((d, i) => {
    const date = reqDate(d?.date, `days[${i}].date`);
    let code: string | null = null;
    if (d.code !== null) {
      if (typeof d.code !== 'string') throw invalid(`days[${i}].code: текст эсвэл null.`);
      code = normalizeStayCode(d.code);
    }
    let room_no: string | null | undefined;
    if (d.room_no === undefined) room_no = undefined;
    else if (d.room_no === null || (typeof d.room_no === 'string' && !d.room_no.trim())) room_no = null;
    else room_no = reqString(d.room_no, `days[${i}].room_no`, 20);
    const expected =
      d.expected_updated_at !== undefined
        ? d.expected_updated_at
        : typeof body.expected_updated_at === 'string'
          ? body.expected_updated_at
          : undefined;
    return { date, code, room_no, expected };
  });
  days.sort((a, b) => (a.date < b.date ? -1 : 1));
  for (let i = 1; i < days.length; i++) if (days[i].date === days[i - 1].date) throw invalid(`Давхар огноо: ${days[i].date}.`);

  const minDate = days[0].date;
  const maxDate = days[days.length - 1].date;
  const roomNos = [...new Set(days.map((d) => d.room_no).filter((r): r is string => !!r))];
  const [empR, staysR, codesR, roomsR] = await db.batch([
    db.prepare('SELECT * FROM employees WHERE id = ?1').bind(id),
    db.prepare('SELECT * FROM stays WHERE employee_id = ?1 AND date BETWEEN ?2 AND ?3 ORDER BY date').bind(id, addDays(minDate, -60), maxDate),
    db.prepare('SELECT code FROM stay_codes'),
    db.prepare('SELECT * FROM rooms WHERE room_no IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(roomNos)),
  ]);
  if (!rows<EmployeeRow>(empR)[0]) throw new ApiError('not_found', 'Ажилтан олдсонгүй.');
  const codes = new Set(rows<{ code: string }>(codesR).map((c) => c.code));
  const rooms = new Map(rows<RoomRow>(roomsR).map((r) => [r.room_no, r]));
  for (const d of days) {
    if (d.code !== null && !codes.has(d.code)) throw invalid(`Код ${d.code} бүртгэлгүй (${d.date}).`, { date: d.date, code: d.code });
    if (d.room_no) assertUsableRoom(rooms.get(d.room_no), d.room_no);
  }

  const existing = new Map(rows<StayRow>(staysR).map((s) => [s.date, s]));
  await throwConflicts(
    db,
    days.map((d) =>
      staleCheck(existing.get(d.date) ?? null, d.expected, {
        employee_id: id,
        date: d.date,
        field: 'code',
        server_value: existing.get(d.date)?.code ?? null,
        your_value: d.code,
      }),
    ),
    body.force,
  );

  // Ажлын төлөв: өмнөх өдрийн өрөөг (энэ хүсэлтээр зассаныг ч) тооцохын тулд
  const work = new Map<string, StayLogValue>([...existing].map(([date, s]) => [date, stayLogValue(s)]));
  const prevRoom = (date: string) => {
    let best: { date: string; v: StayLogValue } | null = null;
    for (const [d, v] of work) if (d < date && (!best || d > best.date)) best = { date: d, v };
    return best?.v ?? null;
  };
  const writes: StayWrite[] = [];
  for (const d of days) {
    const before = existing.has(d.date) ? stayLogValue(existing.get(d.date)!) : null;
    let after: StayLogValue | null = null;
    if (d.code !== null) {
      let room_no: string | null;
      let raw_room: string | null = null;
      if (d.room_no !== undefined) room_no = d.room_no;
      else {
        const ref = work.get(d.date) ?? prevRoom(d.date);
        room_no = ref?.room_no ?? null;
        raw_room = room_no === null ? (ref?.raw_room ?? null) : null;
      }
      after = { code: d.code, room_no, raw_room, source: MANUAL, planned: 0 };
      work.set(d.date, after);
    } else work.delete(d.date);
    writes.push({ employee_id: id, date: d.date, before, after });
  }

  const tx = new Tx(db, { device: deviceOf(body), source: 'app' });
  tx.stays(writes, 'per_day');
  const { change_ids, updated_at } = await tx.commit();
  const changed = new Set(writes.filter((w) => JSON.stringify(w.before) !== JSON.stringify(w.after)).map((w) => w.date));
  const stays: StayDto[] = [];
  for (const w of writes) {
    if (!w.after) continue;
    stays.push(changed.has(w.date) ? toStayDto(id, w.date, w.after, updated_at) : stayDto(existing.get(w.date)!));
  }
  return { ok: true, change_ids, updated_at, stays };
}

// ── POST /api/stays/arrivals | departures ──

type Warning = BulkMovementResponse['warnings'][number];

async function bulkMovement(
  db: D1Database,
  body: BulkArrivalRequest | BulkDepartureRequest,
  kind: 'arrival' | 'departure',
): Promise<BulkMovementResponse> {
  const date = reqDate(body.date, 'date');
  const isCode = kind === 'arrival' ? isArrivalCode : isDepartureCode;
  if (typeof body.code !== 'string' || !isCode(body.code))
    throw invalid(kind === 'arrival' ? 'code: R1 | R2 | R3.' : 'code: D1 | D2 | D3.');
  if (!Array.isArray(body.employees) || !body.employees.length) throw invalid('employees хоосон.');
  if (body.employees.length > 300) throw invalid('employees хэт олон (≤300).');
  const force = optBool(body.force, 'force') ?? false;
  const allowOver = kind === 'arrival' ? (optBool((body as BulkArrivalRequest).allow_over_capacity, 'allow_over_capacity') ?? false) : true;
  const list: MovementEmployee[] = body.employees.map((m, i) => {
    if (!m || typeof m !== 'object') throw invalid(`employees[${i}] буруу.`);
    return { ...m, employee_id: reqInt(m.employee_id, `employees[${i}].employee_id`, 1) };
  });
  const ids = list.map((m) => m.employee_id);

  const [empR, staysR, schedR, roomsR, occR] = await db.batch([
    db.prepare('SELECT * FROM employees WHERE id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(ids)),
    db
      .prepare(
        'SELECT * FROM stays WHERE employee_id IN (SELECT value FROM json_each(?1)) AND date BETWEEN ?2 AND ?3 ORDER BY employee_id, date',
      )
      .bind(JSON.stringify(ids), addDays(date, -45), addDays(date, 60)),
    db.prepare('SELECT * FROM shift_schedule ORDER BY anchor_in_date'),
    db.prepare('SELECT * FROM rooms'),
    occupantsStmt(db, date),
  ]);
  const emps = new Map(rows<EmployeeRow>(empR).map((e) => [e.id, e]));
  const staysBy = new Map<number, StayRow[]>();
  for (const s of rows<StayRow>(staysR)) staysBy.set(s.employee_id, [...(staysBy.get(s.employee_id) ?? []), s]);
  const schedules = rows<ShiftScheduleRow>(schedR);
  const rooms = new Map(rows<RoomRow>(roomsR).map((r) => [r.room_no, r]));
  // Тухайн шөнийн дүүргэлтийн ажлын хуулбар (шинээр ирэгсдийг нэмж тооцно)
  const occ = new Map<number, OccupantRow>(rows<OccupantRow>(occR).map((o) => [o.employee_id, o]));
  const roomOcc = (room_no: string) => [...occ.values()].filter((o) => o.room_no === room_no);

  const results: MovementResult[] = [];
  const warnings = new Map<string, Warning>();
  const writes: StayWrite[] = [];
  const done = new Set<number>();
  for (const m of list) {
    const id = m.employee_id;
    const e = emps.get(id);
    const fail = (reason: MovementResult['reason']) => results.push({ employee_id: id, ok: false, reason });
    if (!e) {
      fail('not_found');
      continue;
    }
    if (done.has(id)) {
      fail('validation');
      continue;
    }
    done.add(id);
    const code = m.code ?? body.code;
    let room: string | undefined;
    if (m.room_no !== undefined && m.room_no !== null && m.room_no !== '') {
      const rr = typeof m.room_no === 'string' ? rooms.get(m.room_no.trim()) : undefined;
      if (!rr || !rr.active || rr.under_repair) {
        fail('validation');
        continue;
      }
      room = m.room_no.trim();
    }
    if (typeof code !== 'string' || !isCode(code)) {
      fail('validation');
      continue;
    }
    const stays = staysBy.get(id) ?? [];
    let plan: StayPlan;
    if (kind === 'arrival') {
      const sched = schedules.find((s) => s.shift_code === e.shift_code) ?? null;
      plan = planArrival(stays, { date, code: code as 'R1', source: MANUAL, room_no: room }, sched);
    } else {
      plan = planDeparture(stays, { date, code: code as 'D1', source: MANUAL, room_no: room });
    }

    // Зөрчил: нөлөөлөх өдрүүдийн хамгийн шинэ updated_at
    const opDates = new Set(plan.ops.map((o) => o.date));
    const conflict = staleCheck(
      latestRow(stays.filter((s) => opDates.has(s.date))),
      m.expected_updated_at,
      { employee_id: id, field: 'stays', server_value: null, your_value: code },
    );
    if (conflict && !force) {
      fail('conflict');
      continue;
    }

    if (kind === 'arrival') {
      const op = plan.ops.find((o) => o.date === date);
      const target = op && op.kind !== 'delete' ? op.after.room_no : null;
      const r = target ? rooms.get(target) : undefined;
      if (r && target) {
        // Маргаашийн код (D1 бол энэ шөнө тоологдохгүй — PRD §6.2, шөнө бүр, бүх өрөөнд): төлөвлөгөөнөөс, эс бөгөөс одоогийн stays-аас
        const tomorrow = addDays(date, 1);
        const nextOp = plan.ops.find((o) => o.date === tomorrow);
        const next_code = nextOp ? (nextOp.kind === 'delete' ? null : nextOp.after.code) : (stays.find((s) => s.date === tomorrow)?.code ?? null);
        const mine: OccupantRow = { employee_id: id, room_no: target, code, emp_code: e.emp_code, surname: e.surname, name: e.name, shift_code: e.shift_code, next_code };
        const others = roomOcc(target).filter((o) => o.employee_id !== id);
        const occupied = nightOccupancy([...others, mine], schedules, date);
        const before = nightOccupancy(roomOcc(target), schedules, date);
        // Зөвхөн энэ хүнээр нэмэгдэж хэтэрвэл (аль хэдийн тэнд хонож байсан бол биш)
        if (occupied > r.room_size && occupied > before) {
          const w = warnings.get(target);
          if (!w || w.occupied < occupied) warnings.set(target, { room_no: target, occupied, capacity: r.room_size });
          if (!allowOver) {
            fail('over_capacity');
            continue;
          }
        }
        occ.set(id, mine);
      }
    } else occ.delete(id);

    writes.push(...stayOpsToWrites(id, plan.ops));
    results.push({
      employee_id: id,
      ok: true,
      stays_written: plan.ops.length,
      ...(plan.skipped.length ? { skipped_manual: plan.skipped.map((s) => s.date) } : {}),
    });
  }

  const tx = new Tx(db, { device: deviceOf(body), source: 'app' });
  tx.stays(writes, 'per_day');
  const { change_ids, updated_at } = await tx.commit();
  return { ok: true, change_ids, updated_at, results, warnings: [...warnings.values()] };
}

// ── POST /api/stays/room-move ──

async function roomMove(db: D1Database, body: RoomMoveRequest): Promise<RoomMoveResponse> {
  const employee_id = reqInt(body.employee_id, 'employee_id', 1);
  const new_room_no = reqString(body.new_room_no, 'new_room_no', 20);
  const from_date = reqDate(body.from_date, 'from_date');
  const allowOver = optBool(body.allow_over_capacity, 'allow_over_capacity') ?? false;

  const [empR, roomR, staysR, occR, schedR] = await db.batch([
    db.prepare('SELECT * FROM employees WHERE id = ?1').bind(employee_id),
    db.prepare('SELECT * FROM rooms WHERE room_no = ?1').bind(new_room_no),
    db.prepare('SELECT * FROM stays WHERE employee_id = ?1 AND date >= ?2 ORDER BY date').bind(employee_id, from_date),
    occupantsStmt(db, from_date, new_room_no),
    db.prepare('SELECT * FROM shift_schedule ORDER BY anchor_in_date'),
  ]);
  const e = rows<EmployeeRow>(empR)[0];
  if (!e) throw new ApiError('not_found', 'Ажилтан олдсонгүй.');
  const room = assertUsableRoom(rows<RoomRow>(roomR)[0], new_room_no);
  const stays = rows<StayRow>(staysR);
  const affected = stays.filter((s) => s.room_no !== new_room_no);

  const newest = affected.reduce<StayRow | null>((b, s) => (!b || s.updated_at > b.updated_at ? s : b), null);
  await throwConflicts(
    db,
    [
      staleCheck(latestRow(affected), body.expected_updated_at, {
        employee_id,
        date: newest?.date ?? from_date,
        field: 'room_no',
        server_value: stays.find((s) => s.date === from_date)?.room_no ?? affected[0]?.room_no ?? null,
        your_value: new_room_no,
      }),
    ],
    body.force,
  );

  // Дүүргэлт: from_date-ийн шөнө (тэр өдөр мөргүй бол R гэж тооцно)
  const myCode = stays.find((s) => s.date === from_date)?.code ?? 'R';
  const others = rows<OccupantRow>(occR).filter((o) => o.employee_id !== employee_id);
  const occupied = nightOccupancy(
    [...others, { employee_id, code: myCode, shift_code: e.shift_code, next_code: stays.find((s) => s.date === addDays(from_date, 1))?.code ?? null }],
    rows<ShiftScheduleRow>(schedR),
    from_date,
  );
  let warning: RoomMoveResponse['warning'];
  if (occupied > room.room_size) {
    warning = { room_no: new_room_no, occupied, capacity: room.room_size };
    if (!allowOver) throw new ApiError('over_capacity', `Өрөө ${new_room_no} дүүрсэн (${occupied}/${room.room_size}).`, warning);
  }

  const tx = new Tx(db, { device: deviceOf(body), source: 'app' });
  tx.stays(
    affected.map((s) => ({
      employee_id,
      date: s.date,
      before: stayLogValue(s),
      after: { ...stayLogValue(s), room_no: new_room_no, raw_room: null },
    })),
    'per_day',
  );
  const { change_ids, updated_at } = await tx.commit();
  return { ok: true, change_ids, updated_at, stays_changed: affected.length, ...(warning ? { warning } : {}) };
}

const parseId = (v: string) => reqInt(v, 'id', 1);

export const routes: RouteDef[] = [
  { route: 'GET /api/employees/:id/stays', handler: (ctx) => getStays(ctx.db, parseId(ctx.params.id), ctx.query) },
  {
    route: 'PUT /api/employees/:id/stays',
    handler: async (ctx) => setStays(ctx.db, parseId(ctx.params.id), await ctx.body<SetStaysRequest>()),
  },
  { route: 'POST /api/stays/arrivals', handler: async (ctx) => bulkMovement(ctx.db, await ctx.body<BulkArrivalRequest>(), 'arrival') },
  {
    route: 'POST /api/stays/departures',
    handler: async (ctx) => bulkMovement(ctx.db, await ctx.body<BulkDepartureRequest>(), 'departure'),
  },
  { route: 'POST /api/stays/room-move', handler: async (ctx) => roomMove(ctx.db, await ctx.body<RoomMoveRequest>()) },
];
