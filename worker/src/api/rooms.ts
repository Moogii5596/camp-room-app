// A04-2: GET /api/rooms, GET /api/rooms/suggest, GET|PATCH /api/rooms/:room_no
// Самбар (PRD §6 #2), өрөө санал болгох, өрөөний тохиргоо (PRD §6.2). Дүүргэлт = src/domain/rules (давтахгүй).
import type {
  GetRoomResponse,
  ListRoomsResponse,
  OccupantKind,
  RoomOccupancyDto,
  RoomOccupant,
  SuggestRoomsResponse,
  UpdateRoomRequest,
  UpdateRoomResponse,
} from '../../../src/domain/types/api';
import type { EmployeeRow, RoomRow, ShiftCodeRow, ShiftScheduleRow, StayCodeRow } from '../../../src/domain/types/db';
import { nightOccupancy, occupancyLevel, stayTotals, suggestRooms } from '../../../src/domain/rules';
import { addDays, ubToday } from '../../../src/domain/schedule/dates';
import { normalizeShiftCode } from '../../../src/domain/import/normalize';
import { first, roomDto, staleCheck, throwConflicts } from './data';
import { deviceOf, invalid, notFound, optBool, optNullableString, q, reqInt } from './http';
import type { RouteDef } from './router';
import { Tx } from './write';

/** Тухайн шөнө өрөөнд stays мөртэй хүн (stays ⨝ employees) */
export interface OccupantRow {
  employee_id: number;
  room_no: string;
  code: string;
  emp_code: string | null;
  surname: string | null;
  name: string;
  shift_code: string | null;
  /** Дараа өдрийн код (D1 бол энэ шөнө тоологдохгүй — шөнө бүр, бүх өрөөнд, PRD §6.2) */
  next_code: string | null;
}

/** date-ийн stays (өрөөтэй) + ажилтны мэдээлэл. room_no өгвөл тэр өрөөний. */
export const occupantsStmt = (db: D1Database, date: string, room_no?: string) =>
  db
    .prepare(
      `SELECT s.employee_id, s.room_no, s.code, e.emp_code, e.surname, e.name, e.shift_code, n.code AS next_code
       FROM stays s JOIN employees e ON e.id = s.employee_id
       LEFT JOIN stays n ON n.employee_id = s.employee_id AND n.date = date(?1, '+1 day')
       WHERE s.date = ?1 AND s.room_no IS NOT NULL AND (?2 IS NULL OR s.room_no = ?2)
       ORDER BY s.room_no, e.surname, e.name`,
    )
    .bind(date, room_no ?? null);

/** Өрөө тус бүрийн тухайн шөнийн оршин суугчид */
export function groupOccupants(rows: readonly OccupantRow[]): Map<string, OccupantRow[]> {
  const m = new Map<string, OccupantRow[]>();
  for (const r of rows) {
    const list = m.get(r.room_no);
    if (list) list.push(r);
    else m.set(r.room_no, [r]);
  }
  return m;
}

/** Өрөөний дүүргэлт (PRD §6.2 дүрэм — домэйн nightOccupancy) */
export function roomOccupancy(
  room: RoomRow,
  occupants: readonly OccupantRow[],
  schedules: readonly ShiftScheduleRow[],
  date: string,
): RoomOccupancyDto {
  const occupied = nightOccupancy(occupants, schedules, date);
  return {
    ...roomDto(room),
    occupied,
    level: occupancyLevel(room, occupied),
    occupants: occupants.map(
      (o): RoomOccupant => ({
        employee_id: o.employee_id,
        emp_code: o.emp_code,
        surname: o.surname ?? '',
        name: o.name,
        shift_code: o.shift_code,
        code: o.code,
      }),
    ),
  };
}

const parseAllowed = (s: string | null) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);

const rows = <T>(r: D1Result) => r.results as unknown as T[];

// ── GET /api/rooms ──

async function listRooms(db: D1Database, sp: URLSearchParams): Promise<ListRoomsResponse> {
  const date = q.date(sp, 'date') ?? ubToday();
  const shift = normalizeShiftCode(q.str(sp, 'shift_code'));
  const block = q.str(sp, 'block_no');
  const [roomsR, occR, schedR, codesR, staysR] = await db.batch([
    db.prepare('SELECT * FROM rooms ORDER BY block_no, CAST(room_no AS INTEGER), room_no'),
    occupantsStmt(db, date),
    db.prepare('SELECT * FROM shift_schedule ORDER BY anchor_in_date'),
    db.prepare('SELECT * FROM stay_codes ORDER BY rowid'),
    db.prepare('SELECT code FROM stays WHERE date = ?1').bind(date),
  ]);
  const schedules = rows<ShiftScheduleRow>(schedR);
  const byRoom = groupOccupants(rows<OccupantRow>(occR));
  const out: RoomOccupancyDto[] = [];
  let occupied = 0;
  let capacity = 0;
  for (const room of rows<RoomRow>(roomsR)) {
    if (block && String(room.block_no) !== block) continue;
    const occ = byRoom.get(room.room_no) ?? [];
    // Ээлжээр шүүх: тухайн ээлжид зориулсан (allowed_shifts) эсвэл тэр шөнө тухайн ээлжийн хүнтэй өрөө
    if (shift && !parseAllowed(room.allowed_shifts).includes(shift) && !occ.some((o) => o.shift_code === shift)) continue;
    const dto = roomOccupancy(room, occ, schedules, date);
    if (room.active) {
      occupied += dto.occupied;
      capacity += room.room_size;
    }
    out.push(dto);
  }
  const t = stayTotals(
    rows<{ code: string }>(staysR).map((s) => s.code),
    rows<StayCodeRow>(codesR),
  );
  return {
    date,
    rooms: out,
    totals: { breakfast: t.breakfast, lunch: t.lunch, dinner: t.dinner, bed_night: t.bed_night, occupied, capacity },
  };
}

// ── GET /api/rooms/:room_no ──

async function getRoom(db: D1Database, room_no: string, date: string): Promise<RoomOccupancyDto> {
  const [roomR, occR, schedR] = await db.batch([
    db.prepare('SELECT * FROM rooms WHERE room_no = ?1').bind(room_no),
    occupantsStmt(db, date, room_no),
    db.prepare('SELECT * FROM shift_schedule ORDER BY anchor_in_date'),
  ]);
  const room = rows<RoomRow>(roomR)[0];
  if (!room) throw notFound(`Өрөө ${room_no} олдсонгүй.`);
  return roomOccupancy(room, rows<OccupantRow>(occR), rows<ShiftScheduleRow>(schedR), date);
}

// ── GET /api/rooms/suggest ──

/** Идэвхтэй ажилтан бүрийн хамгийн сүүлийн өрөө: (date-60 .. date+30) доторх room_no-той хамгийн хожуу өдөр */
export const assignmentsStmt = (db: D1Database, date: string) =>
  db
    .prepare(
      `SELECT employee_id, shift_code, room_no FROM (
         SELECT s.employee_id, e.shift_code, s.room_no,
                ROW_NUMBER() OVER (PARTITION BY s.employee_id ORDER BY s.date DESC) AS rn
         FROM stays s JOIN employees e ON e.id = s.employee_id
         WHERE e.active = 1 AND s.room_no IS NOT NULL AND s.date BETWEEN ?1 AND ?2
       ) WHERE rn = 1`,
    )
    .bind(addDays(date, -60), addDays(date, 30));

async function suggest(db: D1Database, sp: URLSearchParams): Promise<SuggestRoomsResponse> {
  const date = q.date(sp, 'date') ?? ubToday();
  const employeeId = q.int(sp, 'employee_id', 1);
  let shift = normalizeShiftCode(q.str(sp, 'shift_code'));
  let newHire = q.bool(sp, 'new_hire') ?? false;
  if (employeeId !== undefined) {
    const e = await first<EmployeeRow>(db, 'SELECT * FROM employees WHERE id = ?1', employeeId);
    if (!e) throw notFound('Ажилтан олдсонгүй.');
    shift = shift ?? e.shift_code;
  }
  if (shift === 'NEW') newHire = true;
  const [roomsR, schedR, codesR, asgR] = await db.batch([
    db.prepare('SELECT * FROM rooms ORDER BY block_no, CAST(room_no AS INTEGER), room_no'),
    db.prepare('SELECT * FROM shift_schedule ORDER BY anchor_in_date'),
    db.prepare('SELECT * FROM shift_codes ORDER BY rowid'),
    assignmentsStmt(db, date),
  ]);
  const shiftKinds: Record<string, OccupantKind> = {};
  for (const s of rows<ShiftCodeRow>(codesR)) shiftKinds[s.code] = s.kind;
  const assignments = rows<{ employee_id: number; shift_code: string | null; room_no: string }>(asgR).filter(
    (a) => a.employee_id !== employeeId, // өөрөө (өрөө солих) ор эзэлдэггүй гэж тооцно
  );
  return {
    rooms: suggestRooms({
      date,
      shift_code: shift ?? null,
      new_hire: newHire,
      rooms: rows<RoomRow>(roomsR),
      assignments,
      schedules: rows<ShiftScheduleRow>(schedR),
      shiftKinds,
    }),
  };
}

// ── PATCH /api/rooms/:room_no ──

const OCCUPANT_KINDS: readonly OccupantKind[] = ['үндсэн', 'туслан', 'зочин'];
const bit = (b: boolean) => (b ? 1 : 0);
const text = (v: unknown) => (v === null || v === undefined ? null : String(v));

async function updateRoom(db: D1Database, room_no: string, body: UpdateRoomRequest): Promise<UpdateRoomResponse> {
  const room = await first<RoomRow>(db, 'SELECT * FROM rooms WHERE room_no = ?1', room_no);
  if (!room) throw notFound(`Өрөө ${room_no} олдсонгүй.`);

  const next: Partial<Record<keyof RoomRow, string | number | null>> = {};
  if (body.room_size !== undefined) next.room_size = reqInt(body.room_size, 'room_size', 0, 100);
  if (body.allowed_shifts !== undefined) {
    if (!Array.isArray(body.allowed_shifts)) throw invalid('allowed_shifts: жагсаалт байна.');
    const codes = [...new Set(body.allowed_shifts.map((c) => normalizeShiftCode(c)).filter((c): c is string => !!c))];
    if (codes.length) {
      const known = new Set(
        (await db.prepare('SELECT code FROM shift_codes').all<{ code: string }>()).results.map((r) => r.code),
      );
      const bad = codes.filter((c) => !known.has(c));
      if (bad.length) throw invalid(`Ээлжийн код олдсонгүй: ${bad.join(', ')}`, { unknown: bad });
    }
    next.allowed_shifts = codes.length ? codes.join(',') : null;
  }
  if (body.occupant_kind !== undefined) {
    if (!OCCUPANT_KINDS.includes(body.occupant_kind)) throw invalid(`occupant_kind: ${OCCUPANT_KINDS.join(' / ')}.`);
    next.occupant_kind = body.occupant_kind;
  }
  if (body.company !== undefined) next.company = optNullableString(body.company, 'company', 200) ?? null;
  for (const k of ['under_repair', 'is_new_hire_room', 'active'] as const) {
    const v = optBool(body[k], k);
    if (v !== undefined) next[k] = bit(v);
  }

  const changed = (Object.keys(next) as Array<keyof RoomRow>).filter((k) => text(room[k]) !== text(next[k]));
  await throwConflicts(
    db,
    changed.map((field) =>
      staleCheck(room, body.expected_updated_at, {
        room_no,
        field,
        server_value: text(room[field]),
        your_value: text(next[field]),
      }),
    ),
    body.force,
  );
  if (!changed.length) return { ok: true, change_ids: [], updated_at: room.updated_at, room: roomDto(room) };

  const tx = new Tx(db, { device: deviceOf(body), source: 'app' });
  tx.sql(
    `UPDATE rooms SET ${changed.map((k, i) => `${k} = ?${i + 1}`).join(', ')}, updated_at = ?${changed.length + 1}
     WHERE room_no = ?${changed.length + 2}`,
    ...changed.map((k) => next[k]),
    tx.now,
    room_no,
  );
  tx.log(
    ...changed.map((field) => ({
      action: 'rooms.update',
      row_key: room_no,
      field,
      old_value: text(room[field]),
      new_value: text(next[field]),
    })),
  );
  const { change_ids, updated_at } = await tx.commit();
  const updated = { ...room, ...next, updated_at } as RoomRow;
  return { ok: true, change_ids, updated_at, room: roomDto(updated) };
}

export const routes: RouteDef[] = [
  { route: 'GET /api/rooms', handler: (ctx) => listRooms(ctx.db, ctx.query) },
  { route: 'GET /api/rooms/suggest', handler: (ctx) => suggest(ctx.db, ctx.query) },
  {
    route: 'GET /api/rooms/:room_no',
    handler: async (ctx): Promise<GetRoomResponse> => ({
      room: await getRoom(ctx.db, ctx.params.room_no, q.date(ctx.query, 'date') ?? ubToday()),
    }),
  },
  {
    route: 'PATCH /api/rooms/:room_no',
    handler: async (ctx) => updateRoom(ctx.db, ctx.params.room_no, await ctx.body<UpdateRoomRequest>()),
  },
];

/** stays.ts-д: өрөө байхгүй / идэвхгүй / засвартай бол алдаа */
export function assertUsableRoom(room: RoomRow | undefined, room_no: string): RoomRow {
  if (!room) throw invalid(`Өрөө ${room_no} бүртгэлгүй.`, { room_no });
  if (!room.active) throw invalid(`Өрөө ${room_no} идэвхгүй.`, { room_no });
  if (room.under_repair) throw invalid(`Өрөө ${room_no} засвартай.`, { room_no });
  return room;
}
