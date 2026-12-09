// Бичилтийн суурь (AGENTS §2): өгөгдлийн өөрчлөлт + change_log-ийг НЭГ db.batch()-аар.
// Бичдэг handler бүр `Tx`-ээр бичнэ; change_log-гүй өгөгдлийн бичилтийг commit() татгалзана.
//
// D1 хязгаар (2026-12, developers.cloudflare.com/d1/platform/limits): batch = 1 query (free: 50/дуудлага),
// statement бүрт ≤100 bound параметр, ≤100 KB SQL, утга ≤2 MB; өдөрт 100k мөр бичилт (индекс ч тооцогдоно).
// → Олон мөрийг `json_each(?)`-ээр нэг параметрт (≤ ~1.5 MB) багцалж бичнэ; импорт change_log-ийг
//   ажилтан тутамд нэг мөр (`stays.bulk`) болгоно.
//
// change_log-ийн хэлбэр (undo үүн дээр тулгуурлана, A04-3):
//  - Нэг өдөр: action 'stay.insert|update|delete', field 'stays.YYYY-MM-DD', date, old/new = StayLogValue JSON | null
//  - Олон өдөр: action 'stays.bulk', field 'stays', date = эхний өдөр, old/new = Record<date, StayLogValue|null> JSON
//  - Ажилтан: action 'employee.create' (new = мөрийн JSON) | 'employee.update' (field = багана, old/new = текст)
//  - Бусад хүснэгт: action '<table>.update|insert', row_key = PK, field = багана, old/new = текст
//  - Буцаалт: action 'undo', undo_of = op_id | 'import:<id>'
import type { StayOp } from '../../../src/domain/schedule/autofill';
import type { ChangeSource, StayRow, StaySource } from '../../../src/domain/types/db';

export interface StayLogValue {
  code: string;
  room_no: string | null;
  raw_room: string | null;
  source: StaySource;
  planned: 0 | 1;
}

export interface LogEntry {
  action: string;
  employee_id?: number | null;
  field?: string | null;
  old_value?: string | null;
  new_value?: string | null;
  date?: string | null;
  row_key?: string | null;
  /** Анхдагч нь Tx-ийн import_id */
  import_id?: number | null;
  /** Анхдагч нь Tx-ийн source */
  source?: ChangeSource;
  undo_of?: string | null;
}

export interface TxMeta {
  device: string;
  source: ChangeSource;
  import_id?: number | null;
}

/** JSON багцын нэг параметрийн дээд хэмжээ (D1: утга ≤2 MB) */
const JSON_CHUNK_BYTES = 1_500_000;

const encoder = new TextEncoder();
/** UTF-8 байтын урт (кирилл/хятад = 2–3 байт; D1-ийн 2 MB хязгаар байтаар) */
const utf8Len = (s: string) => encoder.encode(s).length;

/** Мөрүүдийг JSON-ийн хэмжээгээр (UTF-8 байт) хэсэглэнэ. */
export function chunkJson<T>(rows: readonly T[], maxBytes = JSON_CHUNK_BYTES): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let size = 2;
  for (const r of rows) {
    const s = JSON.stringify(r);
    const bytes = utf8Len(s);
    if (cur.length && size + bytes + 1 > maxBytes) {
      out.push(`[${cur.join(',')}]`);
      cur = [];
      size = 2;
    }
    cur.push(s);
    size += bytes + 1;
  }
  if (cur.length) out.push(`[${cur.join(',')}]`);
  return out;
}

export const stayLogValue = (s: Pick<StayRow, 'code' | 'room_no' | 'raw_room' | 'source' | 'planned'>): StayLogValue => ({
  code: s.code,
  room_no: s.room_no ?? null,
  raw_room: s.raw_room ?? null,
  source: s.source,
  planned: s.planned ? 1 : 0,
});

/** Stays бичих нэг өдөр (upsert эсвэл устгах). before = change_log-ийн хуучин утга. */
export interface StayWrite {
  employee_id: number;
  date: string;
  before: StayLogValue | null;
  /** null = устгана */
  after: StayLogValue | null;
}

export const stayOpsToWrites = (employee_id: number, ops: readonly StayOp[]): StayWrite[] =>
  ops.map((op) => ({
    employee_id,
    date: op.date,
    before: op.kind === 'insert' ? null : stayLogValue(op.before),
    after: op.kind === 'delete' ? null : stayLogValue(op.after),
  }));

export class Tx {
  readonly op_id: string = crypto.randomUUID();
  readonly now: string = new Date().toISOString();
  private readonly stmts: D1PreparedStatement[] = [];
  /** stmts доторх change_log INSERT ... RETURNING id-ийн байрлал */
  private readonly logStmtIdx: number[] = [];
  private dataStmts = 0;
  private logRows = 0;

  constructor(
    readonly db: D1Database,
    readonly meta: TxMeta,
  ) {}

  /** Өгөгдлийн statement (UPDATE/INSERT/DELETE). updated_at-д `tx.now`-ийг ашиглана. */
  sql(query: string, ...binds: unknown[]): this {
    this.stmts.push(this.db.prepare(query).bind(...binds));
    this.dataStmts++;
    return this;
  }

  /** Бэлэн statement нэмэх (өгөгдөл) */
  stmt(s: D1PreparedStatement): this {
    this.stmts.push(s);
    this.dataStmts++;
    return this;
  }

  /** change_log мөрүүд (олныг нэг statement-аар, json_each) */
  log(...entries: LogEntry[]): this {
    if (!entries.length) return this;
    const rows = entries.map((e) => ({
      device: this.meta.device,
      source: e.source ?? this.meta.source,
      action: e.action,
      employee_id: e.employee_id ?? null,
      field: e.field ?? null,
      old_value: e.old_value ?? null,
      new_value: e.new_value ?? null,
      import_id: e.import_id !== undefined ? e.import_id : (this.meta.import_id ?? null),
      date: e.date ?? null,
      row_key: e.row_key ?? null,
      undo_of: e.undo_of ?? null,
    }));
    for (const chunk of chunkJson(rows)) {
      this.logStmtIdx.push(this.stmts.length);
      this.stmts.push(
        this.db
          .prepare(
            `INSERT INTO change_log (at, device, source, action, employee_id, field, old_value, new_value, import_id, date, row_key, op_id, undo_of, updated_at)
             SELECT ?1, j.value->>'device', j.value->>'source', j.value->>'action', j.value->>'employee_id', j.value->>'field',
                    j.value->>'old_value', j.value->>'new_value', j.value->>'import_id', j.value->>'date', j.value->>'row_key', ?2,
                    j.value->>'undo_of', ?1
             FROM json_each(?3) AS j ORDER BY j.key
             RETURNING id`,
          )
          .bind(this.now, this.op_id, chunk),
      );
    }
    this.logRows += rows.length;
    return this;
  }

  /**
   * Stays-ийн өөрчлөлтийг бичнэ: upsert / delete (json_each-ээр багцалж) + change_log.
   * logMode 'per_day' = өдөр бүр мөр (app үйлдэл); 'bulk' = ажилтан тутамд нэг мөр (импорт — бичилтийн хязгаар).
   */
  stays(
    writes: readonly StayWrite[],
    logMode: 'per_day' | 'bulk' = 'per_day',
    action?: string,
    /** true = уншсанаас хойш өөр төхөөрөмж гараар ('гараар') болгосон өдрийг batch дотор ч дарахгүй (автомат/импорт бичилт) */
    guardManual = false,
  ): this {
    const real = writes.filter((w) => JSON.stringify(w.before) !== JSON.stringify(w.after));
    if (!real.length) return this;
    const upserts = real.filter((w) => w.after).map((w) => ({ e: w.employee_id, d: w.date, ...w.after! }));
    const deletes = real.filter((w) => !w.after).map((w) => ({ e: w.employee_id, d: w.date }));
    for (const chunk of chunkJson(upserts)) {
      this.sql(
        `INSERT INTO stays (employee_id, date, room_no, raw_room, code, source, planned, updated_at)
         SELECT j.value->>'e', j.value->>'d', j.value->>'room_no', j.value->>'raw_room', j.value->>'code', j.value->>'source',
                j.value->>'planned', ?1
         FROM json_each(?2) AS j WHERE 1
         ON CONFLICT (employee_id, date) DO UPDATE SET room_no = excluded.room_no, raw_room = excluded.raw_room,
           code = excluded.code, source = excluded.source, planned = excluded.planned, updated_at = excluded.updated_at
         WHERE ?3 = 0 OR stays.source <> 'гараар' OR excluded.source = 'гараар'`,
        this.now,
        chunk,
        guardManual ? 1 : 0,
      );
    }
    for (const chunk of chunkJson(deletes)) {
      this.sql(
        `DELETE FROM stays WHERE (employee_id, date) IN (SELECT j.value->>'e', j.value->>'d' FROM json_each(?1) AS j)
           AND (?2 = 0 OR source <> 'гараар')`,
        chunk,
        guardManual ? 1 : 0,
      );
    }
    if (logMode === 'per_day') {
      this.log(
        ...real.map((w) => ({
          action: action ?? `stay.${!w.before ? 'insert' : !w.after ? 'delete' : 'update'}`,
          employee_id: w.employee_id,
          field: `stays.${w.date}`,
          date: w.date,
          old_value: w.before ? JSON.stringify(w.before) : null,
          new_value: w.after ? JSON.stringify(w.after) : null,
        })),
      );
    } else {
      const byEmp = new Map<number, StayWrite[]>();
      for (const w of real) byEmp.set(w.employee_id, [...(byEmp.get(w.employee_id) ?? []), w]);
      this.log(
        ...[...byEmp].map(([employee_id, list]) => {
          list.sort((a, b) => (a.date < b.date ? -1 : 1));
          return {
            action: action ?? 'stays.bulk',
            employee_id,
            field: 'stays',
            date: list[0].date,
            old_value: JSON.stringify(Object.fromEntries(list.map((w) => [w.date, w.before]))),
            new_value: JSON.stringify(Object.fromEntries(list.map((w) => [w.date, w.after]))),
          };
        }),
      );
    }
    return this;
  }

  get empty(): boolean {
    return this.stmts.length === 0;
  }

  /** Нэг db.batch(). Буцаана: change_log id-ууд, updated_at (= tx.now). */
  async commit(): Promise<{ change_ids: number[]; updated_at: string; results: D1Result[] }> {
    if (this.dataStmts > 0 && this.logRows === 0) throw new Error('change_log-гүй бичилт (AGENTS §2)');
    if (!this.stmts.length) return { change_ids: [], updated_at: this.now, results: [] };
    const results = await this.db.batch(this.stmts);
    const change_ids = this.logStmtIdx.flatMap((i) => (results[i].results as Array<{ id: number }>).map((r) => r.id));
    return { change_ids, updated_at: this.now, results };
  }
}
