// A04-3: GET /api/reports/* (PRD §6 #12, §6.1) — зөвхөн уншина; .xlsx-ийг браузер src/domain/report-оор бичнэ.
import type { ChangesReportResponse, SummaryReportResponse } from '../../../src/domain/types/api';
import type { EmployeeRow, StayCodeRow, StayRow } from '../../../src/domain/types/db';
import type { AttendanceReportInput, AttendanceReportRow } from '../../../src/domain/report/attendanceSheet';
import { attendanceRowTotals, dailySummary, type SummaryStay } from '../../../src/domain/rules';
import { diffDays, monthRange } from '../../../src/domain/schedule';
import { all } from './data';
import { invalid, reqDate, reqMonth } from './http';
import { CHANGE_LOG_SELECT, changeLogDto, ubRangeUtc, type ChangeLogJoined } from './history';
import type { RouteDef } from './router';

const rows = <T>(r: D1Result) => r.results as unknown as T[];
const MAX_DAYS = 366;
const MAX_CHANGES = 20_000;

function range(sp: URLSearchParams): { from: string; to: string } {
  const from = reqDate(sp.get('from') ?? undefined, 'from');
  const to = reqDate(sp.get('to') ?? undefined, 'to');
  if (from > to) throw invalid('from нь to-оос хойш байна.');
  if (diffDays(from, to) >= MAX_DAYS) throw invalid(`Хугацаа хэт урт (≤${MAX_DAYS} хоног).`);
  return { from, to };
}

/** Сарын хамгийн олон хоносон өрөө (тэнцвэл сүүлд хоносон) */
export function mainRoom(stays: ReadonlyArray<Pick<StayRow, 'date' | 'room_no' | 'raw_room'>>): { room_no: string | null; raw_room: string | null } {
  const count = new Map<string, { n: number; last: string; room_no: string | null; raw_room: string | null }>();
  for (const s of stays) {
    if (!s.room_no && !s.raw_room) continue;
    const k = s.room_no ? `r:${s.room_no}` : `x:${s.raw_room}`;
    const c = count.get(k) ?? { n: 0, last: '', room_no: s.room_no, raw_room: s.room_no ? null : s.raw_room };
    c.n++;
    if (s.date > c.last) c.last = s.date;
    count.set(k, c);
  }
  let best: { n: number; last: string; room_no: string | null; raw_room: string | null } | null = null;
  for (const c of count.values()) if (!best || c.n > best.n || (c.n === best.n && c.last > best.last)) best = c;
  return best ? { room_no: best.room_no, raw_room: best.raw_room } : { room_no: null, raw_room: null };
}

const roomSortKey = (r: string | null) => {
  if (!r) return [Number.MAX_SAFE_INTEGER, ''] as const;
  const n = parseInt(r, 10);
  return [Number.isNaN(n) ? Number.MAX_SAFE_INTEGER - 1 : n, r] as const;
};

// ── GET /api/reports/attendance?month ──

async function attendance(db: D1Database, sp: URLSearchParams): Promise<AttendanceReportInput> {
  const month = reqMonth(sp.get('month') ?? undefined);
  const { from, to } = monthRange(month);
  const [staysR, empR, codesR] = await db.batch([
    db.prepare('SELECT employee_id, date, code, room_no, raw_room FROM stays WHERE date BETWEEN ?1 AND ?2 ORDER BY employee_id, date').bind(from, to),
    db.prepare('SELECT * FROM employees WHERE id IN (SELECT DISTINCT employee_id FROM stays WHERE date BETWEEN ?1 AND ?2)').bind(from, to),
    db.prepare('SELECT * FROM stay_codes ORDER BY rowid'),
  ]);
  const flags = rows<StayCodeRow>(codesR);
  const byEmp = new Map<number, Array<Pick<StayRow, 'date' | 'code' | 'room_no' | 'raw_room'>>>();
  for (const s of rows<StayRow>(staysR)) {
    const list = byEmp.get(s.employee_id);
    if (list) list.push(s);
    else byEmp.set(s.employee_id, [s]);
  }
  const out: AttendanceReportRow[] = [];
  for (const e of rows<EmployeeRow>(empR)) {
    const stays = byEmp.get(e.id) ?? [];
    const days: Record<string, string> = {};
    for (const s of stays) days[s.date] = s.code;
    const room = mainRoom(stays);
    out.push({
      room_no: room.room_no,
      raw_room: room.raw_room,
      shift_code: e.shift_code,
      emp_code: e.emp_code,
      raw_id: e.raw_id,
      surname: e.surname ?? '',
      name: e.name,
      job_position: e.job_position,
      days,
      ...attendanceRowTotals(days, flags),
    });
  }
  out.sort((a, b) => {
    const [na, ra] = roomSortKey(a.room_no ?? a.raw_room ?? null);
    const [nb, rb] = roomSortKey(b.room_no ?? b.raw_room ?? null);
    return na - nb || ra.localeCompare(rb) || (a.shift_code ?? '').localeCompare(b.shift_code ?? '') || a.surname.localeCompare(b.surname) || a.name.localeCompare(b.name);
  });
  return { month, rows: out };
}

// ── GET /api/reports/changes?from&to ──

async function changes(db: D1Database, sp: URLSearchParams): Promise<ChangesReportResponse> {
  const { from, to } = range(sp);
  const { lo, hi } = ubRangeUtc(from, to);
  const list = await all<ChangeLogJoined>(db, `${CHANGE_LOG_SELECT} WHERE c.at >= ?1 AND c.at < ?2 ORDER BY c.id LIMIT ?3`, lo, hi, MAX_CHANGES + 1);
  if (list.length > MAX_CHANGES) throw invalid(`Өөрчлөлт хэт олон (>${MAX_CHANGES}) — хугацааг богиносгоно уу.`);
  return { from, to, rows: list.map(changeLogDto) };
}

// ── GET /api/reports/summary?from&to ──

async function summary(db: D1Database, sp: URLSearchParams): Promise<SummaryReportResponse> {
  const { from, to } = range(sp);
  const [staysR, codesR] = await db.batch([
    db
      .prepare('SELECT s.date, s.code, e.shift_code FROM stays AS s JOIN employees AS e ON e.id = s.employee_id WHERE s.date BETWEEN ?1 AND ?2')
      .bind(from, to),
    db.prepare('SELECT * FROM stay_codes ORDER BY rowid'),
  ]);
  return dailySummary(rows<SummaryStay>(staysR), rows<StayCodeRow>(codesR), from, to);
}

export const routes: RouteDef[] = [
  { route: 'GET /api/reports/attendance', handler: (ctx) => attendance(ctx.db, ctx.query) },
  { route: 'GET /api/reports/changes', handler: (ctx) => changes(ctx.db, ctx.query) },
  { route: 'GET /api/reports/summary', handler: (ctx) => summary(ctx.db, ctx.query) },
];
