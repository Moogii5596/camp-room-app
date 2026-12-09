// A04-3: GET /api/history (PRD §6 #11), POST /api/undo (§6.2 «Нэг товчоор буцаах»).
// Буцаалт: change_id → тухайн үйлдлийн (op_id) бүх мөр; import_id → импортын бүх мөр. Нэг Tx (source 'app'),
// буцаасан мөрүүдийг undone=1, буцаалт бүрийг action 'undo' (undo_of = op_id | 'import:<id>') мөрөөр бичнэ.
import type { ChangeLogDto, ConflictItem, HistoryResponse, UndoRequest, UndoResponse } from '../../../src/domain/types/api';
import type { ChangeLogRow, ChangeSource, StayRow } from '../../../src/domain/types/db';
import { addDays } from '../../../src/domain/schedule';
import { all, employeeLabel, first } from './data';
import { ConflictError, deviceOf, invalid, notFound, optBool, q, reqInt } from './http';
import type { RouteDef } from './router';
import {
  dependentConflicts,
  dependentProbes,
  findConflicts,
  KEYED_TABLES,
  planUndo,
  text,
  type CurrentState,
  type UndoTarget,
} from './undo';
import { chunkJson, stayLogValue, Tx, type LogEntry, type StayWrite } from './write';

const rows = <T>(r: D1Result) => r.results as unknown as T[];
const SOURCES: readonly ChangeSource[] = ['app', 'import', 'автомат'];

// ── DTO, УБ огнооны муж ──

export type ChangeLogJoined = ChangeLogRow & { emp_code: string | null; surname: string | null; name: string | null };

/** change_log + employees (LEFT JOIN) — employee_label-д */
export const CHANGE_LOG_SELECT = `SELECT c.*, e.emp_code, e.surname, e.name FROM change_log AS c LEFT JOIN employees AS e ON e.id = c.employee_id`;

export const changeLogDto = (r: ChangeLogJoined): ChangeLogDto => ({
  id: r.id,
  at: r.at,
  device: r.device,
  source: r.source,
  action: r.action,
  employee_id: r.employee_id,
  employee_label: r.employee_id != null && r.name != null ? employeeLabel({ ...r, name: r.name }) : null,
  field: r.field,
  old_value: r.old_value,
  new_value: r.new_value,
  import_id: r.import_id,
  undone: !!r.undone,
});

/** УБ (UTC+8)-ийн өдрийн эхлэл → UTC ISO (change_log.at-тай харьцуулна) */
export const ubDayStartUtc = (date: string) => `${addDays(date, -1)}T16:00:00.000Z`;

/** from..to (УБ огноо, хоёулаа орно) → [at >= lo, at < hi) */
export const ubRangeUtc = (from?: string, to?: string) => ({
  lo: from ? ubDayStartUtc(from) : null,
  hi: to ? ubDayStartUtc(addDays(to, 1)) : null,
});

// ── GET /api/history ──

async function history(db: D1Database, sp: URLSearchParams): Promise<HistoryResponse> {
  const from = q.date(sp, 'from');
  const to = q.date(sp, 'to');
  if (from && to && from > to) throw invalid('from нь to-оос хойш байна.');
  const employee_id = q.int(sp, 'employee_id', 1);
  const import_id = q.int(sp, 'import_id', 1);
  const source = q.str(sp, 'source');
  if (source !== undefined && !SOURCES.includes(source as ChangeSource)) throw invalid(`source: ${SOURCES.join(' | ')}.`);
  const limit = q.int(sp, 'limit', 1, 500) ?? 100;
  const cursorStr = q.str(sp, 'cursor');
  const cursor = cursorStr === undefined ? undefined : reqInt(cursorStr, 'cursor', 1);
  const { lo, hi } = ubRangeUtc(from, to);

  const list = await all<ChangeLogJoined>(
    db,
    `${CHANGE_LOG_SELECT}
     WHERE (?1 IS NULL OR c.at >= ?1) AND (?2 IS NULL OR c.at < ?2) AND (?3 IS NULL OR c.employee_id = ?3)
       AND (?4 IS NULL OR c.import_id = ?4) AND (?5 IS NULL OR c.source = ?5) AND (?6 IS NULL OR c.id < ?6)
     ORDER BY c.id DESC LIMIT ?7`,
    lo,
    hi,
    employee_id ?? null,
    import_id ?? null,
    source ?? null,
    cursor ?? null,
    limit + 1,
  );
  const more = list.length > limit;
  const items = list.slice(0, limit).map(changeLogDto);
  return { items, next_cursor: more ? String(items[items.length - 1].id) : null };
}

// ── POST /api/undo ──

/** Tx-ийн бүх лог мөрөнд undo_of оноох (tx.stays()-ийн лог ч) */
class UndoTx extends Tx {
  constructor(
    db: D1Database,
    device: string,
    private readonly undoOf: string,
  ) {
    super(db, { device, source: 'app', import_id: null });
  }
  override log(...entries: LogEntry[]): this {
    return super.log(...entries.map((e) => ({ ...e, undo_of: this.undoOf })));
  }
}

const MAX_CONFLICTS = 200;
const SELECT_TARGET = 'SELECT id, action, employee_id, field, old_value, new_value, date, row_key FROM change_log';

/** Импортын бүх мөр. Хойно буцаагдаагүй өөр импорт байвал хориглоно (хойших импорт энэ импортын мөрүүд дээр тулгуурласан). */
async function loadImport(db: D1Database, import_id: number): Promise<{ targets: UndoTarget[]; undoOf: string }> {
  const [impR, rowsR, newerR] = await db.batch([
    db.prepare('SELECT id FROM imports WHERE id = ?1').bind(import_id),
    db.prepare(`${SELECT_TARGET} WHERE import_id = ?1 AND undone = 0 AND action <> 'undo' ORDER BY id`).bind(import_id),
    db
      .prepare(
        `SELECT i.id, i.file_name FROM imports AS i WHERE i.id > ?1
           AND NOT EXISTS (SELECT 1 FROM change_log AS c WHERE c.action = 'undo' AND c.undo_of = 'import:' || i.id)
         ORDER BY i.id DESC LIMIT 1`,
      )
      .bind(import_id),
  ]);
  if (!rows(impR).length) throw notFound('Импорт олдсонгүй.');
  const targets = rows<UndoTarget>(rowsR);
  if (!targets.length) throw invalid('Энэ импорт аль хэдийн буцаагдсан (буцаах мөр алга).');
  const newer = rows<{ id: number; file_name: string }>(newerR)[0];
  if (newer)
    throw invalid(`Хойно хийсэн импорт #${newer.id} («${newer.file_name}») буцаагдаагүй байна — эхлээд түүнийг буцаана уу.`, {
      newer_import_id: newer.id,
    });
  return { targets, undoOf: `import:${import_id}` };
}

async function loadTargets(db: D1Database, body: UndoRequest): Promise<{ targets: UndoTarget[]; undoOf: string }> {
  const hasChange = body.change_id !== undefined && body.change_id !== null;
  const hasImport = body.import_id !== undefined && body.import_id !== null;
  if (hasChange === hasImport) throw invalid('change_id эсвэл import_id-ийн яг нэгийг өгнө.');
  if (hasImport) return loadImport(db, reqInt(body.import_id, 'import_id', 1));
  const id = reqInt(body.change_id, 'change_id', 1);
  const row = await first<ChangeLogRow & { is_commit: number }>(
    db,
    `SELECT c.*, (c.import_id IS NOT NULL AND c.op_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM change_log AS x WHERE x.op_id = c.op_id AND x.action = 'import.commit')) AS is_commit
     FROM change_log AS c WHERE c.id = ?1`,
    id,
  );
  if (!row) throw notFound('Түүхийн мөр олдсонгүй.');
  if (row.action === 'undo') throw invalid('Буцаалтыг буцаах боломжгүй.');
  if (row.undone) throw invalid('Энэ засвар аль хэдийн буцаагдсан.');
  // Импортын commit үйлдлийн мөр → бүхэл импортыг буцаана (/api/imports-д undone харагдана)
  if (row.is_commit && row.import_id != null) return loadImport(db, row.import_id);
  const op = row.op_id ?? `legacy:${row.id}`;
  const targets = row.op_id
    ? await all<UndoTarget>(db, `${SELECT_TARGET} WHERE op_id = ?1 AND undone = 0 AND action <> 'undo' ORDER BY id`, op)
    : [row];
  return { targets, undoOf: op };
}

const pkOf = (table: string) => (table === 'employees' ? 'id' : KEYED_TABLES[table as keyof typeof KEYED_TABLES].pk);

async function undo(db: D1Database, body: UndoRequest): Promise<UndoResponse> {
  const force = optBool(body.force, 'force') ?? false;
  const device = deviceOf(body);
  const { targets, undoOf } = await loadTargets(db, body);
  const plan = planUndo(targets);
  if (!plan.done.length)
    throw invalid('Буцаах боломжтой өөрчлөлт алга.', { skipped: plan.skipped.map((s) => ({ id: s.id, action: s.action })) });
  const maxId = Math.max(...targets.map((t) => t.id));

  // ── Одоогийн төлөв + хойших хамаарал + ашиглагдаж буй өдрийн код (нэг batch) ──
  const stmts: D1PreparedStatement[] = [];
  const kinds: string[] = [];
  for (const chunk of chunkJson(plan.stays.map((s) => ({ e: s.employee_id, d: s.date })))) {
    stmts.push(
      db
        .prepare(`SELECT s.* FROM stays AS s JOIN json_each(?1) AS j ON s.employee_id = j.value->>'e' AND s.date = j.value->>'d'`)
        .bind(chunk),
    );
    kinds.push('stays');
  }
  const keysBy = new Map<string, Set<string>>();
  const addKey = (t: string, k: string) => keysBy.set(t, (keysBy.get(t) ?? new Set()).add(k));
  for (const f of plan.fields) addKey(f.table, f.key);
  for (const d of plan.deactivate) addKey(d.table, d.key);
  const stayCodeDeletes = plan.deleteRows.filter((d) => d.table === 'stay_codes');
  for (const d of stayCodeDeletes) addKey('stay_codes', d.key);
  for (const [table, keys] of keysBy) {
    stmts.push(db.prepare(`SELECT * FROM ${table} WHERE ${pkOf(table)} IN (SELECT value FROM json_each(?1))`).bind(JSON.stringify([...keys])));
    kinds.push(table);
  }
  if (stayCodeDeletes.length) {
    stmts.push(
      db
        .prepare('SELECT DISTINCT code FROM stays WHERE code IN (SELECT value FROM json_each(?1))')
        .bind(JSON.stringify(stayCodeDeletes.map((d) => d.key))),
    );
    kinds.push('#used');
  }
  // Үүсгэсэн мөр бүрийн хойших (энэ буцаалтад ороогүй, буцаагдаагүй) засвар — нэг query
  const probes = dependentProbes(plan);
  if (probes.length) {
    stmts.push(
      db
        .prepare(
          `SELECT j.key AS k, c.device, c.at, c.action FROM json_each(?1) AS j
           LEFT JOIN change_log AS c ON c.id = (
             SELECT c2.id FROM change_log AS c2 WHERE c2.id > ?2 AND c2.undone = 0 AND c2.action <> 'undo' AND (
               (j.value->>'e' IS NOT NULL AND c2.employee_id = j.value->>'e')
               OR (j.value->>'rk' IS NOT NULL AND c2.row_key = j.value->>'rk' AND c2.action LIKE (j.value->>'t') || '.%'))
             ORDER BY c2.id DESC LIMIT 1)`,
        )
        .bind(JSON.stringify(probes), maxId),
    );
    kinds.push('#deps');
  }
  const cur: CurrentState = { stays: new Map(), rows: new Map() };
  const used = new Set<string>();
  const deps: Array<{ device: string | null; at: string; action: string } | null> = probes.map(() => null);
  if (stmts.length) {
    const res = await db.batch(stmts);
    res.forEach((r, i) => {
      const kind = kinds[i];
      if (kind === 'stays') {
        for (const s of rows<StayRow>(r)) cur.stays.set(`${s.employee_id}|${s.date}`, { ...stayLogValue(s), updated_at: s.updated_at });
      } else if (kind === '#used') {
        for (const u of rows<{ code: string }>(r)) used.add(u.code);
      } else if (kind === '#deps') {
        for (const d of rows<{ k: number; device: string | null; at: string | null; action: string | null }>(r))
          if (d.action) deps[Number(d.k)] = { device: d.device, at: d.at ?? '', action: d.action };
      } else {
        const pk = pkOf(kind);
        for (const row of rows<Record<string, unknown> & { updated_at: string }>(r)) cur.rows.set(`${kind}|${String(row[pk])}`, row);
      }
    });
  }

  // ── Зөрчил: хойно өөрчлөгдсөн утга, хойно засагдсан үүсгэсэн мөр, ашиглагдаж буй өдрийн код ──
  const conflicts = findConflicts(plan, cur);
  const extra: ConflictItem[] = dependentConflicts(plan, deps);
  const inUse = stayCodeDeletes.filter((d) => used.has(d.key));
  for (const d of inUse)
    extra.push({
      room_no: d.key,
      field: 'stay_codes.code',
      server_value: 'ашиглагдаж байна',
      your_value: null,
      server_updated_at: text(cur.rows.get(`stay_codes|${d.key}`)?.updated_at) ?? '',
      server_device: null,
    });
  if ((conflicts.length || extra.length) && !force) {
    const list = conflicts.slice(0, MAX_CONFLICTS);
    const found = list.length
      ? await all<{ k: number; device: string | null; at: string | null }>(
          db,
          `SELECT j.key AS k, c.device, c.at FROM json_each(?1) AS j
           LEFT JOIN change_log AS c ON c.id = (
             SELECT c2.id FROM change_log AS c2 WHERE c2.id > ?2 AND (
               (j.value->>'e' IS NOT NULL AND c2.employee_id = j.value->>'e'
                 AND (j.value->>'d' IS NULL OR c2.date = j.value->>'d' OR c2.field = 'stays'))
               OR (j.value->>'rk' IS NOT NULL AND c2.row_key = j.value->>'rk'))
             ORDER BY c2.id DESC LIMIT 1)`,
          JSON.stringify(list.map((c) => c.probe)),
          maxId,
        )
      : [];
    const byK = new Map(found.map((p) => [Number(p.k), p]));
    const items: ConflictItem[] = list.map(({ probe: _probe, ...c }, i) => ({
      ...c,
      server_device: byK.get(i)?.device ?? null,
      server_updated_at: c.server_updated_at || byK.get(i)?.at || '',
    }));
    throw new ConflictError([...items, ...extra].slice(0, MAX_CONFLICTS), 'Буцаах мөрийг хойно өөр засвар өөрчилсөн байна.');
  }
  // force: ашиглагдаж буй өдрийн кодыг устгахгүй, undone болгохгүй (шалтгаантай алгасна)
  if (inUse.length) {
    const skipIds = new Set(inUse.flatMap((d) => d.ids));
    plan.deleteRows = plan.deleteRows.filter((d) => !inUse.includes(d));
    plan.done = plan.done.filter((id) => !skipIds.has(id));
    plan.skipped.push(...targets.filter((t) => skipIds.has(t.id)).map((t) => ({ ...t, reason: 'stay_code_in_use' })));
    if (!plan.done.length) throw invalid('Өдрийн код ашиглагдаж байгаа тул буцаах боломжгүй.', { skipped: inUse.map((d) => d.key) });
  }

  // ── Бичилт ──
  const tx = new UndoTx(db, device, undoOf);
  const writes: StayWrite[] = plan.stays.map((s) => {
    const now = cur.stays.get(`${s.employee_id}|${s.date}`);
    return { employee_id: s.employee_id, date: s.date, before: now ? stayLogValue(now) : null, after: s.restore };
  });
  const bulk = targets.some((t) => t.field === 'stays');
  tx.stays(writes, bulk ? 'bulk' : 'per_day', 'undo');

  const logs: LogEntry[] = [];
  for (const f of plan.fields) {
    const row = cur.rows.get(`${f.table}|${f.key}`);
    if (!row) continue; // мөр устсан (force) — сэргээх зүйлгүй
    const now = text(row[f.field]);
    if (now === f.restore) continue;
    tx.sql(
      `UPDATE ${f.table} SET ${f.field} = ?1, updated_at = ?2 WHERE ${pkOf(f.table)} = ?3`,
      f.restore,
      tx.now,
      f.table === 'employees' ? Number(f.key) : f.key,
    );
    logs.push({
      action: 'undo',
      ...(f.table === 'employees' ? { employee_id: Number(f.key) } : { row_key: f.key }),
      field: f.table === 'employees' ? f.field : `${f.table}.${f.field}`,
      old_value: now,
      new_value: f.restore,
    });
  }
  // Үүсгэсэн мөр → active = 0 (одоо идэвхтэй мөрийг л; лог-д бодит өмнөх утга)
  const deact = new Map<string, Array<{ key: string; prev: string | null }>>();
  for (const d of plan.deactivate) {
    const row = cur.rows.get(`${d.table}|${d.key}`);
    const prev = text(row?.active);
    if (!row || prev === '0') continue;
    deact.set(d.table, [...(deact.get(d.table) ?? []), { key: d.key, prev }]);
  }
  for (const [table, list] of deact) {
    tx.sql(
      `UPDATE ${table} SET active = 0, updated_at = ?1 WHERE ${pkOf(table)} IN (SELECT value FROM json_each(?2))`,
      tx.now,
      JSON.stringify(list.map((x) => (table === 'employees' ? Number(x.key) : x.key))),
    );
    for (const { key, prev } of list)
      logs.push({
        action: 'undo',
        ...(table === 'employees' ? { employee_id: Number(key) } : { row_key: key }),
        field: table === 'employees' ? 'active' : `${table}.active`,
        old_value: prev,
        new_value: '0',
      });
  }
  for (const d of plan.deleteRows) {
    if (d.table === 'stay_codes') {
      if (!cur.rows.has(`stay_codes|${d.key}`)) continue;
      tx.sql('DELETE FROM stay_codes WHERE code = ?1', d.key);
    } else tx.sql('DELETE FROM shift_schedule WHERE shift_code = ?1', d.key);
    logs.push({ action: 'undo', row_key: d.key, field: `${d.table}.delete`, old_value: null, new_value: null });
  }
  if (plan.deleteShiftChanges.length) {
    tx.sql('DELETE FROM shift_changes WHERE id IN (SELECT value FROM json_each(?1))', JSON.stringify(plan.deleteShiftChanges));
    logs.push(
      ...plan.deleteShiftChanges.map((id) => ({ action: 'undo', row_key: String(id), field: 'shift_changes.delete', old_value: null, new_value: null })),
    );
  }
  for (const m of plan.markers) logs.push({ action: 'undo', row_key: m.row_key, field: 'import', old_value: m.new_value, new_value: null });
  // Буцаасан мөрүүдийг тэмдэглэнэ (өгөгдлийн statement — change_log-ийн 'undo' мөрүүд дагалдана)
  for (const chunk of chunkJson(plan.done))
    tx.sql('UPDATE change_log SET undone = 1, updated_at = ?1 WHERE id IN (SELECT value FROM json_each(?2))', tx.now, chunk);
  // Бүх утга аль хэдийн сэргэсэн (force) ч буцаалт түүхэнд үлдэнэ
  if (!logs.length && !writes.some((w) => JSON.stringify(w.before) !== JSON.stringify(w.after)))
    logs.push({ action: 'undo', field: 'noop', old_value: null, new_value: null });
  tx.log(...logs);
  const { change_ids, updated_at } = await tx.commit();
  const res: UndoResponse & { skipped?: Array<{ id: number; action: string; reason: string }> } = {
    ok: true,
    change_ids,
    updated_at,
    reverted: plan.done.length,
  };
  if (plan.skipped.length) res.skipped = plan.skipped.map((s) => ({ id: s.id, action: s.action, reason: s.reason ?? 'unknown_action' }));
  return res;
}

export const routes: RouteDef[] = [
  { route: 'GET /api/history', handler: (ctx) => history(ctx.db, ctx.query) },
  { route: 'POST /api/undo', handler: async (ctx) => undo(ctx.db, await ctx.body<UndoRequest>()) },
];

