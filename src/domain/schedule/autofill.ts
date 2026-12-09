// Автомат бөглөлт ба явалтаар хасах (PRD §3 дүрэм 1–4, §2.9 overtime).
// Нэг ажилтны stays дээр ажиллана: оролт = одоогийн мөрүүд, гаралт = өөрчлөлтийн жагсаалт (insert/update/delete)
// + гараар зассан тул алгассан өдрүүд. Worker (A04) нь ops-ийг SQL + change_log болгож нэг batch-аар бичнэ;
// браузер ижил кодоор урьдчилсан харагдац гаргана.
import type { ChangeSource, IsoDate, NewChangeLog, StayRow, StaySource } from '../types/db';
import { addDays } from './dates';
import { departureForArrival, projectedCode, type ShiftSchedule } from './cycle';

/** Нэг өдрийн байршил (StayRow-ийн ажилтнаас бусад талбар) */
export type DayStay = Pick<StayRow, 'date' | 'code' | 'source' | 'planned' | 'room_no' | 'raw_room'>;

export type StayOp =
  | { kind: 'insert'; date: IsoDate; after: DayStay }
  | { kind: 'update'; date: IsoDate; before: DayStay; after: DayStay }
  | { kind: 'delete'; date: IsoDate; before: DayStay };

export interface SkippedDay {
  date: IsoDate;
  /** manual: гараар зассан өдрийг автомат дарахгүй (PRD §3 дүрэм 4) */
  reason: 'manual';
  existing: DayStay;
  /** Бичих гэсэн код (null = устгах гэсэн) */
  wanted: string | null;
}

export interface StayPlan {
  ops: StayOp[];
  skipped: SkippedDay[];
}

export const MANUAL: StaySource = 'гараар';
export const AUTO: StaySource = 'автомат';
export const ARRIVAL_CODES = ['R1', 'R2', 'R3'] as const;
export const DEPARTURE_CODES = ['D1', 'D2', 'D3'] as const;
export type ArrivalCode = (typeof ARRIVAL_CODES)[number];
export type DepartureCode = (typeof DEPARTURE_CODES)[number];

export const isArrivalCode = (c: string): c is ArrivalCode => (ARRIVAL_CODES as readonly string[]).includes(c);
export const isDepartureCode = (c: string): c is DepartureCode => (DEPARTURE_CODES as readonly string[]).includes(c);
/** Тухайн шөнө кемпт хонох код (R, R1–R3) */
export const isOnsiteCode = (c: string): boolean => c === 'R' || isArrivalCode(c);

interface WriteOpts {
  source: StaySource;
  /** room_no-г өгөөгүй бол: тухайн өдрийн → өмнөх хамгийн ойрын өдрийн өрөө */
  room_no?: string | null;
  /** Хэрэглэгч «дарах» гэж баталсан: гараар зассан өдрийг ч энэ үйлдэл өөрчилнө (PRD §3 дүрэм 4-ийн үл хамаарах) */
  force?: boolean;
}

export interface ArrivalInput extends WriteOpts {
  date: IsoDate;
  code: ArrivalCode;
  /**
   * Явах өдөр (D-код энэ өдөр бичигдэхгүй — «out»-оор эсвэл гараар). R-ийг departure-ийн өмнөх өдөр хүртэл бөглөнө.
   * null = хуваарьгүй ажилтан: R бөглөхгүй (эсвэл until хүртэл).
   */
  departure: IsoDate | null;
  /** departure=null үед R бөглөх сүүлийн өдөр (орно) */
  until?: IsoDate;
}

export interface DepartureInput extends WriteOpts {
  date: IsoDate;
  code: DepartureCode;
  /** 1 = төлөвлөсөн явалт (жнь overtime-ийн дараах D1); анхдагч 0 */
  planned?: 0 | 1;
}

export interface ExtensionInput extends WriteOpts {
  from: IsoDate;
  /** R бөглөх сүүлийн өдөр (орно) */
  until: IsoDate;
}

const sameStay = (a: DayStay, b: DayStay) =>
  a.code === b.code && a.source === b.source && a.planned === b.planned && a.room_no === b.room_no && a.raw_room === b.raw_room;

/**
 * Нэг ажилтны stays дээрх төлөвлөгч. Үйлдлүүдийг дараалан хэрэглэж (ирэх → явах …), эцэст нь `result()`
 * анхны төлөвөөс ялгаатайг ops болгон буцаана (устгаад дахин ижил бичсэн өдөр op үүсгэхгүй).
 */
export class StayPlanner {
  private readonly original = new Map<IsoDate, DayStay>();
  private readonly work = new Map<IsoDate, DayStay>();
  private readonly skipped = new Map<IsoDate, SkippedDay>();

  constructor(stays: readonly DayStay[]) {
    for (const s of stays) {
      const copy: DayStay = { date: s.date, code: s.code, source: s.source, planned: s.planned, room_no: s.room_no, raw_room: s.raw_room ?? null };
      this.original.set(s.date, copy);
      this.work.set(s.date, { ...copy });
    }
  }

  get(date: IsoDate): DayStay | undefined {
    return this.work.get(date);
  }

  /** Одоогийн төлөв (огноогоор эрэмбэлсэн) */
  snapshot(): DayStay[] {
    return [...this.work.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  /** date-ийн өмнөх (орохгүй) хамгийн ойрын мөр */
  private previous(date: IsoDate): DayStay | undefined {
    let best: DayStay | undefined;
    for (const s of this.work.values()) if (s.date < date && (!best || s.date > best.date)) best = s;
    return best;
  }

  private resolveRoom(date: IsoDate, room?: string | null): { room_no: string | null; raw_room: string | null } {
    if (room !== undefined) return { room_no: room, raw_room: null };
    const ref = this.work.get(date) ?? this.previous(date);
    return { room_no: ref?.room_no ?? null, raw_room: ref?.room_no == null ? (ref?.raw_room ?? null) : null };
  }

  private skip(existing: DayStay, wanted: string | null) {
    this.skipped.set(existing.date, { date: existing.date, reason: 'manual', existing: { ...existing }, wanted });
  }

  /** Гараар бичсэн өдрийг зөвхөн гараар хийсэн үйлдэл л өөрчилнө */
  private protectedFrom(existing: DayStay | undefined, source: StaySource, force = false): boolean {
    return !force && !!existing && existing.source === MANUAL && source !== MANUAL;
  }

  private write(next: DayStay, force = false): boolean {
    const e = this.work.get(next.date);
    if (this.protectedFrom(e, next.source, force)) {
      if (e!.code !== next.code) this.skip(e!, next.code);
      return false;
    }
    this.work.set(next.date, next);
    return true;
  }

  private remove(date: IsoDate, source: StaySource, force = false): boolean {
    const e = this.work.get(date);
    if (!e) return true;
    if (this.protectedFrom(e, source, force)) {
      this.skip(e, null);
      return false;
    }
    this.work.delete(date);
    return true;
  }

  /**
   * Ирэлт (PRD §3 дүрэм 1, 2): ирэх өдөр code; дараагийн өдрөөс departure-ийн өмнөх өдөр хүртэл R (автомат, planned).
   * Замд D-код (явалт бүртгэгдсэн) таарвал зогсоно; гараар зассан өдрийг алгасна.
   */
  arrive(input: ArrivalInput): this {
    const room = this.resolveRoom(input.date, input.room_no);
    const ok = this.write({ date: input.date, code: input.code, source: input.source, planned: 0, ...room }, input.force);
    if (!ok) return this;
    const last = input.departure ? addDays(input.departure, -1) : (input.until ?? input.date);
    this.fillR(addDays(input.date, 1), last, room, true, input.force);
    return this;
  }

  /**
   * from..last (орно) өдрүүдэд R (автомат). stopAtDeparture=true бол бүртгэгдсэн D-код дээр зогсоно,
   * false бол (overtime) гараар бус D-кодыг R-ээр солино.
   */
  private fillR(
    from: IsoDate,
    last: IsoDate,
    room: { room_no: string | null; raw_room: string | null },
    stopAtDeparture: boolean,
    force = false,
  ) {
    for (let d = from; d <= last; d = addDays(d, 1)) {
      const e = this.work.get(d);
      const manual = !!e && e.source === MANUAL && !force;
      if (e && isDepartureCode(e.code) && (stopAtDeparture || manual)) {
        if (!stopAtDeparture) this.skip(e, 'R');
        break;
      }
      if (e && manual) {
        if (e.code !== 'R') this.skip(e, 'R');
        continue;
      }
      if (e && e.code === 'R') continue; // импорт / өмнөх автомат R хэвээр
      this.work.set(d, { date: d, code: 'R', source: AUTO, planned: 1, ...room });
    }
  }

  /**
   * Явалт (PRD §3 дүрэм 3): явах өдөр code (R байсныг солино); хойших урьдчилсан R-ийн дараалсан хэсгийг устгана,
   * түүний төгсгөлийн автомат/төлөвлөсөн D-код (хуучин төлөвлөсөн явалт)-ыг ч устгана. Гараар зассан өдөрт зогсоно.
   */
  depart(input: DepartureInput): this {
    const room = this.resolveRoom(input.date, input.room_no);
    const ok = this.write({ date: input.date, code: input.code, source: input.source, planned: input.planned ?? 0, ...room }, input.force);
    if (!ok) return this;
    for (let d = addDays(input.date, 1); ; d = addDays(d, 1)) {
      const e = this.work.get(d);
      if (!e) break;
      if (e.code === 'R') {
        // Гараар бичсэн R-ийг алгасна (skipped-д), дараалсан хэсгийн цаашхи автомат R-ийг үргэлжлүүлэн хасна
        this.remove(d, AUTO, input.force);
        continue;
      }
      if (isDepartureCode(e.code) && (e.source === AUTO || e.planned === 1)) this.remove(d, AUTO, input.force);
      break;
    }
    return this;
  }

  /** Сунгалт (overtime, PRD §2.9): from..until өдрүүдэд R; гараар бус D-кодыг R-ээр солино. */
  extend(input: ExtensionInput): this {
    const room = this.resolveRoom(input.from, input.room_no);
    this.fillR(input.from, input.until, room, false, input.force);
    // fillR зөвхөн автомат эх сурвалжаар бичдэг; үйлдлийн эх сурвалж (жнь «ээлж солилцоо») эхний өдөрт
    const first = this.work.get(input.from);
    if (first && first.source === AUTO && first.code === 'R' && input.source !== AUTO)
      this.work.set(input.from, { ...first, source: input.source, planned: 0 });
    return this;
  }

  /**
   * Хуваарь өөрчлөгдөхөд (PRD §3: «зөвхөн ирээдүйн төлөвлөсөн өдрүүд»): today-аас хойших автомат R-ийг
   * шинэ хуваариар дахин бодно. Гараар зассан, импортын, ээлж солилцооны өдрийг хөндөхгүй.
   */
  recomputeFuture(schedule: ShiftSchedule, today: IsoDate): this {
    const future = [...this.work.values()].filter((s) => s.date > today).sort((a, b) => (a.date < b.date ? -1 : 1));
    const todayRow = this.work.get(today);
    const todayOnsite = !!todayRow && isOnsiteCode(todayRow.code);
    const todayScheduled = projectedCode(schedule, today);
    const inRotation = todayScheduled === 'R1' || todayScheduled === 'R';
    // Өнөөдөр кемпт боловч хуваарийн дагуу биш (overtime / ээлжийн бусаар) бол хуваарийн явах өдөр мэдэгдэхгүй →
    // дараалсан R-ийг хөндөхгүй (эс бол дараагийн мөчлөгийн явалт хүртэл ~3 долоо хоног буруу сунгана).
    const keep = new Set<IsoDate>();
    if (todayOnsite && !inRotation)
      for (let d = addDays(today, 1); this.work.get(d)?.code === 'R'; d = addDays(d, 1)) keep.add(d);
    for (const s of future) if (s.source === AUTO && s.code === 'R' && !keep.has(s.date)) this.work.delete(s.date);

    const anchors: DayStay[] = [];
    if (todayOnsite && inRotation) anchors.push(todayRow!);
    for (const s of future) if (s.source !== AUTO && isArrivalCode(s.code) && this.work.has(s.date)) anchors.push(this.work.get(s.date)!);

    for (const a of anchors) {
      const dep = departureForArrival(schedule, a.date);
      this.fillR(addDays(a.date, 1), addDays(dep, -1), { room_no: a.room_no, raw_room: a.raw_room }, true);
    }
    return this;
  }

  result(): StayPlan {
    const ops: StayOp[] = [];
    const dates = new Set([...this.original.keys(), ...this.work.keys()]);
    for (const date of [...dates].sort()) {
      const before = this.original.get(date);
      const after = this.work.get(date);
      if (before && after) {
        if (!sameStay(before, after)) ops.push({ kind: 'update', date, before, after });
      } else if (after) ops.push({ kind: 'insert', date, after });
      else if (before) ops.push({ kind: 'delete', date, before });
    }
    const skipped = [...this.skipped.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
    return { ops, skipped };
  }
}

// ───────────── Нэг үйлдлийн товч функцууд ─────────────

/** Хуваарьт ажилтны ирэлт: явах өдрийг өөрийн ээлжийн хуваариас тооцно (schedule=null → хуваарьгүй). */
export function planArrival(
  stays: readonly DayStay[],
  input: Omit<ArrivalInput, 'departure'> & { departure?: IsoDate | null },
  schedule: ShiftSchedule | null,
): StayPlan {
  const departure = input.departure !== undefined ? input.departure : schedule ? departureForArrival(schedule, input.date) : null;
  return new StayPlanner(stays).arrive({ ...input, departure }).result();
}

export function planDeparture(stays: readonly DayStay[], input: DepartureInput): StayPlan {
  return new StayPlanner(stays).depart(input).result();
}

export function planExtension(stays: readonly DayStay[], input: ExtensionInput): StayPlan {
  return new StayPlanner(stays).extend(input).result();
}

export function planRecompute(stays: readonly DayStay[], schedule: ShiftSchedule, today: IsoDate): StayPlan {
  return new StayPlanner(stays).recomputeFuture(schedule, today).result();
}

/** ops-ийг stays дээр хэрэглэсэн шинэ төлөв (урьдчилсан харагдац, тест) */
export function applyOps(stays: readonly DayStay[], ops: readonly StayOp[]): DayStay[] {
  const m = new Map(stays.map((s) => [s.date, s]));
  for (const op of ops) {
    if (op.kind === 'delete') m.delete(op.date);
    else m.set(op.date, op.after);
  }
  return [...m.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * ops → change_log мөрүүд (PRD §3 дүрэм 4: автоматаар устсан/солигдсон мөр бүр түүхэнд).
 * field = 'stays.<YYYY-MM-DD>', old/new = JSON {code, room_no, source} — undo-д огноо, утга хангалттай.
 */
export function planToChangeLog(
  employee_id: number,
  ops: readonly StayOp[],
  meta: { device: string | null; source: ChangeSource; import_id?: number | null },
): NewChangeLog[] {
  const val = (s: DayStay | undefined) => (s ? JSON.stringify({ code: s.code, room_no: s.room_no, source: s.source }) : null);
  return ops.map((op) => ({
    device: meta.device,
    source: meta.source,
    action: `stay.${op.kind}`,
    employee_id,
    field: `stays.${op.date}`,
    old_value: val(op.kind === 'insert' ? undefined : op.before),
    new_value: val(op.kind === 'delete' ? undefined : op.after),
    import_id: meta.import_id ?? null,
  }));
}
