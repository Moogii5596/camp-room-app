/**
 * change_log мөрийг монголоор унших (PRD §6 #12): юу (хүснэгт/талбар), өмнөх → шинэ. Зөвхөн харуулах хэлбэр —
 * хэлбэр нь worker/src/api/write.ts-ийн тайлбарт (stays: StayLogValue JSON, stays.bulk: огноо → утга, <table>.update: текст).
 */
import type { ChangeLogDto, ChangeSource } from '@/domain/types/api';

export const SOURCE_LABEL: Record<ChangeSource, string> = { app: 'Апп', import: 'Импорт', автомат: 'Автомат' };

const TABLE_LABEL: Record<string, string> = {
  rooms: 'Өрөө',
  shift_codes: 'Ээлжийн код',
  stay_codes: 'Өдрийн код',
  shift_schedule: 'Ээлжийн хуваарь',
  driver_types: 'Жолоочийн төрөл',
  shift_changes: 'Ээлж солилцоо',
  employees: 'Ажилтан',
  stays: 'Өдрийн бүртгэл',
};

const FIELD_LABEL: Record<string, string> = {
  emp_code: 'ID',
  raw_id: 'Түүхий ID',
  surname: 'Овог',
  name: 'Нэр',
  job_position: 'Албан тушаал',
  shift_code: 'Ээлж',
  phone: 'Утас',
  department: 'Хэлтэс',
  active: 'Идэвхтэй',
  room_size: 'Багтаамж',
  allowed_shifts: 'Хос ээлж',
  under_repair: 'Засвартай',
  occupant_kind: 'Хэн байрлах',
  company: 'Компани',
  is_new_hire_room: 'Шинэ ажилтны өрөө',
  room_type: 'Төрөл',
  block_no: 'Блок',
  label: 'Нэр',
  kind: 'Төрөл',
  has_schedule: 'Хуваарьтай',
  fixed_room: 'Тогтмол өрөө',
  breakfast: 'Өглөө',
  lunch: 'Өдөр',
  dinner: 'Орой',
  bed_night: 'Ор хоног',
  anchor_in_date: 'Ирэх өдөр (эхлэл)',
  cycle_days: 'Мөчлөг (хоног)',
  onsite_days: 'Кемпт (хоног)',
  room_no: 'Өрөө',
};

const BOOL_FIELDS = new Set(['active', 'under_repair', 'is_new_hire_room', 'has_schedule', 'breakfast', 'lunch', 'dinner', 'bed_night']);

interface StayVal {
  code: string;
  room_no: string | null;
  raw_room?: string | null;
  source?: string;
}

function parse<T>(s: string | null): T | null {
  if (s == null) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

const stayText = (v: StayVal | null) => (v ? `${v.code}${v.room_no ? ` (${v.room_no})` : v.raw_room ? ` (${v.raw_room})` : ''}` : '—');
const md = (date: string) => `${date.slice(5, 7)}/${date.slice(8, 10)}`;

function fieldValue(field: string, v: string | null): string {
  if (v == null || v === '') return '—';
  if (BOOL_FIELDS.has(field)) return v === '1' || v === 'true' ? 'Тийм' : v === '0' || v === 'false' ? 'Үгүй' : v;
  if (field === 'allowed_shifts') {
    const arr = parse<string[]>(v);
    return Array.isArray(arr) ? (arr.length ? arr.join('+') : 'Ээлжгүй') : v;
  }
  return v;
}

export interface ChangeView {
  title: string;
  /** «өмнөх → шинэ» мөрүүд */
  lines: string[];
}

/** Өдрийн бүртгэлийн өөрчлөлт: огноо тус бүрээр «11/05: R → D1» (≤ max мөр). */
function stayLines(oldV: string | null, newV: string | null, max = 6): string[] {
  const o = parse<Record<string, StayVal | null>>(oldV) ?? {};
  const n = parse<Record<string, StayVal | null>>(newV) ?? {};
  const dates = [...new Set([...Object.keys(o), ...Object.keys(n)])].sort();
  const lines = dates.slice(0, max).map((d) => `${md(d)}: ${stayText(o[d] ?? null)} → ${stayText(n[d] ?? null)}`);
  if (dates.length > max) lines.push(`…бас ${dates.length - max} өдөр`);
  return lines;
}

function rowSummary(json: string | null, keys: string[]): string {
  const r = parse<Record<string, unknown>>(json);
  if (!r) return json ?? '';
  return keys
    .filter((k) => r[k] != null && r[k] !== '')
    .map((k) => `${FIELD_LABEL[k] ?? k}: ${fieldValue(k, String(r[k]))}`)
    .join(', ');
}

export function describeChange(c: ChangeLogDto): ChangeView {
  const a = c.action;
  const f = c.field ?? '';
  if (a === 'import.commit') {
    const s = parse<{ file_name?: string; file_kind?: string; rows?: number; added?: number; changed?: number; skipped?: number; stay_writes?: number }>(c.new_value);
    return {
      title: `Импорт: ${s?.file_name ?? ''}`.trim(),
      lines: s
        ? [`${s.file_kind === 'shiftchange' ? 'Ээлж солилцоо' : 'Ирц'} · ${s.rows ?? 0} мөр · шинэ ${s.added ?? 0} · өөрчлөгдсөн ${s.changed ?? 0} · алгассан ${s.skipped ?? 0}`]
        : [],
    };
  }
  if (a === 'employee.create') return { title: 'Ажилтан нэмсэн', lines: [rowSummary(c.new_value, ['emp_code', 'raw_id', 'surname', 'name', 'shift_code', 'job_position'])] };
  if (a === 'employee.update') return { title: `Ажилтан · ${FIELD_LABEL[f] ?? f}`, lines: [`${fieldValue(f, c.old_value)} → ${fieldValue(f, c.new_value)}`] };
  if (a === 'stays.bulk' || a === 'stays.recompute') {
    const n = Object.keys(parse<Record<string, unknown>>(c.new_value) ?? parse<Record<string, unknown>>(c.old_value) ?? {}).length;
    return { title: `${a === 'stays.recompute' ? 'Хуваариар дахин бодсон' : 'Өдрийн бүртгэл'} · ${n} өдөр`, lines: stayLines(c.old_value, c.new_value) };
  }
  if (a.startsWith('stay.')) {
    const date = f.startsWith('stays.') ? f.slice(6) : '';
    const verb = a === 'stay.insert' ? 'нэмсэн' : a === 'stay.delete' ? 'хассан' : 'зассан';
    return {
      title: `Өдрийн код ${verb}${date ? ` · ${date}` : ''}`,
      lines: [`${stayText(parse<StayVal>(c.old_value))} → ${stayText(parse<StayVal>(c.new_value))}`],
    };
  }
  if (a === 'shift_changes.insert') {
    const r = parse<{ date?: string; kind?: string; note?: string }>(c.new_value);
    const kind = r?.kind === 'in' ? 'ирнэ' : r?.kind === 'out' ? 'явна' : r?.kind === 'overtime' ? 'сунгасан' : r?.kind ?? '';
    return { title: 'Ээлж солилцоо', lines: [`${r?.date ?? ''} ${r?.note ?? ''} (${kind})`.trim()] };
  }
  if (a === 'undo') {
    if (f === 'import') return { title: 'Импортыг буцаасан', lines: [] };
    if (f === 'noop') return { title: 'Буцаалт (өөрчлөх зүйлгүй)', lines: [] };
    if (f === 'stays' || f.startsWith('stays.')) {
      const lines = f === 'stays' ? stayLines(c.old_value, c.new_value) : [`${stayText(parse<StayVal>(c.old_value))} → ${stayText(parse<StayVal>(c.new_value))}`];
      return { title: `Буцаалт · өдрийн бүртгэл${f.startsWith('stays.') ? ` ${f.slice(6)}` : ''}`, lines };
    }
    if (f.endsWith('.delete')) return { title: `Буцаалт · ${TABLE_LABEL[f.split('.')[0]] ?? f.split('.')[0]} устгасан`, lines: [] };
    const [table, col] = f.includes('.') ? f.split('.') : ['employees', f];
    return {
      title: `Буцаалт · ${TABLE_LABEL[table] ?? table} · ${FIELD_LABEL[col] ?? col}`,
      lines: [`${fieldValue(col, c.old_value)} → ${fieldValue(col, c.new_value)}`],
    };
  }
  const m = /^([a-z_]+)\.(insert|update)$/.exec(a);
  if (m) {
    const table = TABLE_LABEL[m[1]] ?? m[1];
    if (m[2] === 'insert') {
      const r = parse<Record<string, unknown>>(c.new_value);
      const key = r ? String(r.room_no ?? r.code ?? r.shift_code ?? '') : '';
      return { title: `${table} нэмсэн${key ? ` · ${key}` : ''}`, lines: [rowSummary(c.new_value, Object.keys(r ?? {}).filter((k) => k !== 'updated_at' && k !== 'room_no' && k !== 'code' && k !== 'shift_code'))] };
    }
    return { title: `${table} · ${FIELD_LABEL[f] ?? f}`, lines: [`${fieldValue(f, c.old_value)} → ${fieldValue(f, c.new_value)}`] };
  }
  return { title: a, lines: c.old_value != null || c.new_value != null ? [`${c.old_value ?? '—'} → ${c.new_value ?? '—'}`] : [] };
}
