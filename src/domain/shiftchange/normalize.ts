// Ээлж солилцооны файлд л хэрэгтэй нүдний хэвшүүлэлт (PRD §2.7). Цэвэр TS.
// ID / нэр / ээлжийн код / өрөөг `src/domain/import`-оос (нэг газар) — энд давтахгүй.
import { cleanText, nameKey } from '../import';
import type { IsoDate } from '../types/api';

export type ShiftChangeNote = 'R1' | 'R2' | 'R3' | 'D1' | 'D2' | 'D3' | 'OVERTIME';
const NOTES: readonly string[] = ['R1', 'R2', 'R3', 'D1', 'D2', 'D3', 'OVERTIME'];
/** note-д монгол гарнаас бичигдэх магадлалтай кирилл үсэг */
const NOTE_CYR: Record<string, string> = { Р: 'R', Д: 'D', О: 'O', Т: 'T', Е: 'E', М: 'M' };

/** note баганын утга: «r1», «Р1», «Overtime», «over time», «OT» → хэвшсэн; танигдахгүй бол null. */
export function normalizeNote(v: unknown): ShiftChangeNote | null {
  const s = cleanText(v);
  if (!s) return null;
  const n = [...s.toUpperCase().replace(/[\s_-]+/g, '')].map((ch) => NOTE_CYR[ch] ?? ch).join('');
  if (n === 'OT') return 'OVERTIME';
  return NOTES.includes(n) ? (n as ShiftChangeNote) : null;
}

export function noteKind(note: ShiftChangeNote): 'in' | 'out' | 'overtime' {
  if (note === 'OVERTIME') return 'overtime';
  return note[0] === 'R' ? 'in' : 'out';
}

/** Утас: нэг нүдэнд олон (мөр шилжилт, таслал, ;, /, зай) → «99054659, 89061343». Хоосон → null. */
export function normalizePhone(v: unknown): string | null {
  if (v == null) return null;
  const s = typeof v === 'number' ? String(Math.trunc(v)) : String(v);
  const parts = s
    .split(/[\r\n,;/]+|\s+(?=\+?\d)/)
    .map((p) => p.replace(/[^\d+]/g, ''))
    .filter((p) => /\d/.test(p));
  const uniq = [...new Set(parts)];
  return uniq.length ? uniq.join(', ') : null;
}

/**
 * ID-аар таарсан мөрийн нэрийг харьцуулах сул түлхүүр: цифр, тэмдэгт хасна
 * («Сансархишиг 940» = «Сансархишиг», «Мөнх-Эрдэнэ714» = «Мөнх-Эрдэнэ»). Зөвхөн «нэг ID өөр нэр» (§2.8.5)-ийг
 * шалгахад — нэрээр хайхад биш (import-ийн nameKey-д хийвэл «Автобус 1», «Автобус 2» нэг хүн болно).
 */
export function looseNameKey(surname: string | null | undefined, name: string | null | undefined): string | null {
  const letters = (x: string | null | undefined) => (x ?? '').replace(/[^\p{L}]+/gu, ' ');
  return nameKey(letters(surname), letters(name));
}

// ───────── Огноо ─────────

const pad = (n: number) => String(n).padStart(2, '0');

function validYmd(y: number, m: number, d: number): IsoDate | null {
  if (y < 1990 || y > 2200 || m < 1 || m > 12 || d < 1) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Excel-ийн огнооны серийн дугаар (1900 систем) → 'YYYY-MM-DD'. */
export function excelSerialToIso(serial: number): IsoDate | null {
  if (!Number.isFinite(serial) || serial < 1) return null;
  const dt = new Date((Math.floor(serial) - 25569) * 86_400_000); // 25569 = 1970-01-01
  return validYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * date багана (§2.7): 20261111 (тоо/текст), Excel огноо (серийн дугаар эсвэл Date), '2026-11-11', '2026.11.11',
 * '2026/11/11'. Танихгүй → null.
 */
export function parseDateCell(v: unknown): IsoDate | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    // SheetJS cellDates: орон нутгийн шөнө дунд → UTC-д хагас өдөр нэмж бүтэн өдрийг авна (цагийн бүсээс үл хамаарна)
    const t = new Date(v.getTime() + 12 * 3_600_000);
    return validYmd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  if (typeof v === 'number') {
    if (Number.isInteger(v) && v >= 19000101 && v <= 22001231) {
      return validYmd(Math.floor(v / 10000), Math.floor(v / 100) % 100, v % 100);
    }
    return v < 100000 ? excelSerialToIso(v) : null;
  }
  const s = String(v).trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return validYmd(+m[1], +m[2], +m[3]);
  m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(s);
  if (m) return validYmd(+m[1], +m[2], +m[3]);
  if (/^\d+(\.\d+)?$/.test(s)) return parseDateCell(Number(s));
  return null;
}
