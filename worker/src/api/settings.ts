// A04-3: /api/settings* (PRD §6 #13) — тохиргоо унших, ээлжийн хуваарь / ээлжийн код / өдрийн код / жолоочийн төрөл засах.
// Бичилт бүр change_log-д row_key-тэй (<table>.update талбар тус бүр; шинээр үүсгэвэл <table>.insert) → undo-д.
import type {
  SettingsResponse,
  UpdateDriverTypeRequest,
  UpdateShiftCodeRequest,
  UpdateShiftScheduleRequest,
  UpdateStayCodeRequest,
  WriteResult,
} from '../../../src/domain/types/api';
import type { ShiftScheduleRow, StayRow } from '../../../src/domain/types/db';
import { addDays, planRecompute, ubToday, validateSchedule } from '../../../src/domain/schedule';
import { normalizeShiftCode, normalizeStayCode } from '../../../src/domain/import/normalize';
import { driverTypeDto, first, loadConfig, scheduleDto, shiftCodeDto, stayCodeDto, type DriverTypeWithId } from './data';
import { deviceOf, invalid, notFound, optBool, optNullableString, reqDate, reqInt, reqString } from './http';
import type { RouteDef } from './router';
import { text } from './undo';
import { stayOpsToWrites, Tx, type StayWrite } from './write';

const rows = <T>(r: D1Result) => r.results as unknown as T[];
const KINDS = ['үндсэн', 'туслан', 'зочин'] as const;
const bit = (b: boolean) => (b ? 1 : 0);

type Values = Record<string, string | number | null>;

/**
 * Нэг мөрийг шинэчлэх / үүсгэх: өөрчлөгдсөн талбар бүрт UPDATE + '<table>.update' лог; мөр байхгүй бол INSERT +
 * '<table>.insert' (new = мөрийн JSON). Өөрчлөлтгүй бол юу ч бичихгүй.
 */
function upsertRow(tx: Tx, table: string, pk: string, key: string, cur: Values | null, next: Values): boolean {
  if (!cur) {
    const cols = Object.keys(next);
    tx.sql(
      `INSERT INTO ${table} (${pk}, ${cols.join(', ')}, updated_at) VALUES (?1, ${cols.map((_, i) => `?${i + 2}`).join(', ')}, ?${cols.length + 2})`,
      key,
      ...cols.map((c) => next[c]),
      tx.now,
    );
    tx.log({ action: `${table}.insert`, row_key: key, new_value: JSON.stringify({ [pk]: key, ...next, updated_at: tx.now }) });
    return true;
  }
  const changed = Object.keys(next).filter((k) => text(cur[k]) !== text(next[k]));
  if (!changed.length) return false;
  tx.sql(
    `UPDATE ${table} SET ${changed.map((k, i) => `${k} = ?${i + 1}`).join(', ')}, updated_at = ?${changed.length + 1} WHERE ${pk} = ?${changed.length + 2}`,
    ...changed.map((k) => next[k]),
    tx.now,
    key,
  );
  tx.log(
    ...changed.map((field) => ({ action: `${table}.update`, row_key: key, field, old_value: text(cur[field]), new_value: text(next[field]) })),
  );
  return true;
}

const result = async (tx: Tx, fallback: string): Promise<WriteResult> => {
  if (tx.empty) return { ok: true, change_ids: [], updated_at: fallback };
  const { change_ids, updated_at } = await tx.commit();
  return { ok: true, change_ids, updated_at };
};

// ── GET /api/settings ──

async function getSettings(db: D1Database): Promise<SettingsResponse> {
  const [cfg, nh] = await Promise.all([
    loadConfig(db),
    db.prepare('SELECT room_no FROM rooms WHERE is_new_hire_room = 1 AND active = 1 ORDER BY room_no').all<{ room_no: string }>(),
  ]);
  return {
    shift_codes: cfg.shiftCodes.map(shiftCodeDto),
    shift_schedule: cfg.schedules.map(scheduleDto),
    stay_codes: cfg.stayCodes.map(stayCodeDto),
    driver_types: cfg.driverTypes.map(driverTypeDto),
    new_hire_rooms: nh.results.map((r) => r.room_no),
  };
}

// ── PUT /api/settings/shift-schedule/:shift_code ──

/** Ирээдүйн автомат мөрийг дахин бодох муж: өнөөдрөөс 30 хоног өмнөөс 90 хоног хойш (+мөчлөг — fillR хүрэх) */
const RECOMPUTE_BACK = 30;
const RECOMPUTE_AHEAD = 90;

async function putSchedule(db: D1Database, rawCode: string, body: UpdateShiftScheduleRequest): Promise<WriteResult & { recomputed?: number; skipped_days?: number }> {
  const shift_code = normalizeShiftCode(rawCode);
  if (!shift_code) throw invalid('shift_code заавал.');
  const next = {
    shift_code,
    anchor_in_date: reqDate(body.anchor_in_date, 'anchor_in_date'),
    cycle_days: reqInt(body.cycle_days, 'cycle_days', 2, 366),
    onsite_days: reqInt(body.onsite_days, 'onsite_days', 0, 365),
  };
  const errors = validateSchedule(next);
  if (errors.length) throw invalid(errors.join('; '), { errors });
  const recompute = optBool(body.recompute_future, 'recompute_future') ?? false;

  const [codeR, schedR] = await db.batch([
    db.prepare('SELECT code FROM shift_codes WHERE code = ?1').bind(shift_code),
    db.prepare('SELECT * FROM shift_schedule WHERE shift_code = ?1').bind(shift_code),
  ]);
  if (!rows(codeR).length) throw notFound(`Ээлж ${shift_code} олдсонгүй.`);
  const cur = rows<ShiftScheduleRow>(schedR)[0] ?? null;

  const tx = new Tx(db, { device: deviceOf(body), source: 'app' });
  const { shift_code: _pk, ...values } = next;
  upsertRow(tx, 'shift_schedule', 'shift_code', shift_code, cur as unknown as Values | null, values);

  let recomputed = 0;
  let skipped_days = 0;
  if (recompute) {
    const today = ubToday();
    const from = addDays(today, -RECOMPUTE_BACK);
    const to = addDays(today, RECOMPUTE_AHEAD + next.cycle_days);
    const stays = (
      await db
        .prepare(
          `SELECT s.* FROM stays AS s JOIN employees AS e ON e.id = s.employee_id
           WHERE e.active = 1 AND e.shift_code = ?1 AND s.date BETWEEN ?2 AND ?3 ORDER BY s.employee_id, s.date`,
        )
        .bind(shift_code, from, to)
        .all<StayRow>()
    ).results;
    const byEmp = new Map<number, StayRow[]>();
    for (const s of stays) byEmp.set(s.employee_id, [...(byEmp.get(s.employee_id) ?? []), s]);
    const writes: StayWrite[] = [];
    for (const [id, list] of byEmp) {
      const plan = planRecompute(list, next, today);
      skipped_days += plan.skipped.length;
      if (plan.ops.length) recomputed++;
      writes.push(...stayOpsToWrites(id, plan.ops));
    }
    tx.stays(writes, 'bulk', 'stays.recompute', true);
  }
  const res = await result(tx, cur?.updated_at ?? new Date().toISOString());
  return recompute ? { ...res, recomputed, skipped_days } : res;
}

// ── PUT /api/settings/shift-codes/:code ──

async function putShiftCode(db: D1Database, rawCode: string, body: UpdateShiftCodeRequest): Promise<WriteResult> {
  const code = normalizeShiftCode(rawCode);
  if (!code || code.length > 20) throw invalid('code буруу.');
  const cur = await first<Values & { updated_at: string }>(db, 'SELECT * FROM shift_codes WHERE code = ?1', code);
  const next: Values = {};
  if (body.label !== undefined) next.label = reqString(body.label, 'label', 100);
  if (body.kind !== undefined) {
    if (!(KINDS as readonly unknown[]).includes(body.kind)) throw invalid(`kind: ${KINDS.join(' / ')}.`);
    next.kind = body.kind;
  }
  const hs = optBool(body.has_schedule, 'has_schedule');
  if (hs !== undefined) next.has_schedule = bit(hs);
  if (body.fixed_room !== undefined) {
    const room = optNullableString(body.fixed_room, 'fixed_room', 20) ?? null;
    if (room && !(await first(db, 'SELECT 1 AS x FROM rooms WHERE room_no = ?1', room))) throw invalid(`Өрөө ${room} бүртгэлгүй.`);
    next.fixed_room = room;
  }
  const active = optBool(body.active, 'active');
  if (active !== undefined) next.active = bit(active);
  if (!cur && (next.label === undefined || next.kind === undefined)) throw invalid('Шинэ ээлжийн код: label, kind заавал.');

  const tx = new Tx(db, { device: deviceOf(body), source: 'app' });
  upsertRow(tx, 'shift_codes', 'code', code, cur, next);
  return result(tx, cur?.updated_at ?? new Date().toISOString());
}

// ── PUT /api/settings/stay-codes/:code ──

const FLAGS = ['breakfast', 'lunch', 'dinner', 'bed_night'] as const;

async function putStayCode(db: D1Database, rawCode: string, body: UpdateStayCodeRequest): Promise<WriteResult> {
  const code = normalizeStayCode(rawCode);
  if (!code || code.length > 10) throw invalid('code буруу.');
  const cur = await first<Values & { updated_at: string }>(db, 'SELECT * FROM stay_codes WHERE code = ?1', code);
  const next: Values = {};
  if (body.label !== undefined) next.label = reqString(body.label, 'label', 100);
  for (const f of FLAGS) if (body[f] !== undefined) next[f] = reqInt(body[f], f, 0, 1);
  if (!cur && (next.label === undefined || FLAGS.some((f) => next[f] === undefined)))
    throw invalid(`Шинэ өдрийн код: label, ${FLAGS.join(', ')} заавал.`);

  const tx = new Tx(db, { device: deviceOf(body), source: 'app' });
  upsertRow(tx, 'stay_codes', 'code', code, cur, next);
  return result(tx, cur?.updated_at ?? new Date().toISOString());
}

// ── PUT /api/settings/driver-types/:id (id = rowid) ──

async function putDriverType(db: D1Database, rawId: string, body: UpdateDriverTypeRequest): Promise<WriteResult> {
  const id = reqInt(rawId, 'id', 1);
  const cur = await first<DriverTypeWithId>(db, 'SELECT rowid AS id, * FROM driver_types WHERE rowid = ?1', id);
  if (!cur) throw notFound('Жолоочийн төрөл олдсонгүй.');
  const next: Values = {};
  if (body.label !== undefined) next.label = reqString(body.label, 'label', 100);
  if (body.room_no !== undefined) {
    const room = reqString(body.room_no, 'room_no', 20);
    if (!(await first(db, 'SELECT 1 AS x FROM rooms WHERE room_no = ?1', room))) throw invalid(`Өрөө ${room} бүртгэлгүй.`);
    next.room_no = room;
  }
  const active = optBool(body.active, 'active');
  if (active !== undefined) next.active = bit(active);

  const tx = new Tx(db, { device: deviceOf(body), source: 'app' });
  const { id: _id, ...row } = cur;
  upsertRow(tx, 'driver_types', 'code', cur.code, row as unknown as Values, next);
  return result(tx, cur.updated_at);
}

export const routes: RouteDef[] = [
  { route: 'GET /api/settings', handler: (ctx) => getSettings(ctx.db) },
  {
    route: 'PUT /api/settings/shift-schedule/:shift_code',
    handler: async (ctx) => putSchedule(ctx.db, ctx.params.shift_code, await ctx.body<UpdateShiftScheduleRequest>()),
  },
  {
    route: 'PUT /api/settings/shift-codes/:code',
    handler: async (ctx) => putShiftCode(ctx.db, ctx.params.code, await ctx.body<UpdateShiftCodeRequest>()),
  },
  {
    route: 'PUT /api/settings/stay-codes/:code',
    handler: async (ctx) => putStayCode(ctx.db, ctx.params.code, await ctx.body<UpdateStayCodeRequest>()),
  },
  {
    route: 'PUT /api/settings/driver-types/:id',
    handler: async (ctx) => putDriverType(ctx.db, ctx.params.id, await ctx.body<UpdateDriverTypeRequest>()),
  },
];
