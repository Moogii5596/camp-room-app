// Ээлж солилцооны файлын нүдний утгыг хэвшүүлэх (PRD §2.7, §2.8). Цэвэр TS.
// TODO(A00): ID / нэр / ээлжийн кодын хэвшүүлэлтийг A02-2 (`src/domain/import`)-тай нэгтгэх — нэг л газар байх ёстой.
import type { IsoDate } from '../types/api';

/** Хоосон бол null, бусад нь trim + дотоод зайг нэг болгосон текст. */
export function cleanText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
}

/** §2.8: зөвхөн цифр (угтвар үсэг, зай хаяна). Цифргүй/хоосон → null. Эхний тэгийг хадгална (харуулах хэлбэр). */
export function normalizeEmpCode(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.trunc(v)) : null;
  const digits = String(v).replace(/\D/g, '');
  return digits === '' ? null : digits;
}

/** §2.8: харьцуулах түлхүүр — эхний тэггүй (2103 = 02103). */
export function empCodeKey(code: string | null | undefined): string | null {
  const digits = code ? code.replace(/\D/g, '') : '';
  if (!digits) return null;
  return digits.replace(/^0+/, '') || '0';
}

/** Овог + нэрээр тааруулах түлхүүр (жижиг үсэг, зай нэгтгэсэн). */
export function nameKey(surname: string | null | undefined, name: string | null | undefined): string {
  return `${surname ?? ''}|${name ?? ''}`.toLocaleLowerCase('mn').replace(/\s+/g, ' ').trim();
}

// Кирилл → латин (ижил харагддаг үсэг): «В»→B гэх мэт (PRD §2.4, §2.5).
const CYR_TO_LAT: Record<string, string> = {
  А: 'A', В: 'B', С: 'C', Д: 'D', Е: 'E', Н: 'H', К: 'K', М: 'M', О: 'O', Р: 'R', Т: 'T', Х: 'X', У: 'Y', З: 'Z',
};
function cyrToLat(s: string): string {
  return s.replace(/[АВСДЕНКМОРТХУЗ]/g, (c) => CYR_TO_LAT[c] ?? c);
}

/** Ээлжийн код: том үсэг, зайгүй, кирилл→латин (Bus=BUS, «В»=B). Хоосон → null. */
export function normalizeShiftCode(v: unknown): string | null {
  const s = cleanText(v);
  if (!s) return null;
  return cyrToLat(s.toLocaleUpperCase('mn').replace(/\s+/g, ''));
}

export type ShiftChangeNote = 'R1' | 'R2' | 'R3' | 'D1' | 'D2' | 'D3' | 'OVERTIME';
const NOTES: readonly string[] = ['R1', 'R2', 'R3', 'D1', 'D2', 'D3', 'OVERTIME'];

/** note баганын утга: «r1», «Р1», «Overtime», «over time» → хэвшсэн; танигдахгүй бол null. */
export function normalizeNote(v: unknown): ShiftChangeNote | null {
  const s = cleanText(v);
  if (!s) return null;
  const n = cyrToLat(s.toLocaleUpperCase('mn').replace(/[\s_-]+/g, ''));
  return NOTES.includes(n) ? (n as ShiftChangeNote) : null;
}

export function noteKind(note: ShiftChangeNote): 'in' | 'out' | 'overtime' {
  if (note === 'OVERTIME') return 'overtime';
  return note[0] === 'R' ? 'in' : 'out';
}

/** Нэг нүдэнд олон утас (мөр шилжилт, таслал, ;) → «99054659, 89061343». */
export function normalizePhone(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const parts = String(typeof v === 'number' ? Math.trunc(v) : v)
    .split(/[\r\n,;/]+/)
    .map((p) => p.replace(/\s+/g, '').trim())
    .filter(Boolean);
  return parts.length ? [...new Set(parts)].join(', ') : null;
}

/** Өрөөний дугаар: 824, «824», « 824 » → '824'. Хоосон → null. */
export function normalizeRoom(v: unknown): string | null {
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.trunc(v)) : null;
  return cleanText(v);
}

// ───────── Огноо ─────────

function isValidYmd(y: number, m: number, d: number): boolean {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}
function ymd(y: number, m: number, d: number): IsoDate | null {
  return isValidYmd(y, m, d) ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
}

/** Excel огнооны серийн дугаар (1900 систем) → IsoDate. */
export function excelSerialToIso(serial: number): IsoDate | null {
  if (!Number.isFinite(serial) || serial < 1) return null;
  const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
  return ymd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/** date багана: 20261111 (тоо/текст), Excel огноо (серийн тоо эсвэл Date), '2026-11-11', '2026.11.11', '2026/11/11'. */
export function parseDateCell(v: unknown): IsoDate | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) {
    return Number.isNaN(v.getTime()) ? null : ymd(v.getFullYear(), v.getMonth() + 1, v.getDate());
  }
  if (typeof v === 'number') {
    if (v >= 19000101 && v <= 22001231 && Number.isInteger(v)) {
      return ymd(Math.floor(v / 10000), Math.floor(v / 100) % 100, v % 100);
    }
    return v < 100000 ? excelSerialToIso(v) : null;
  }
  const s = String(v).trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/.exec(s);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  if (/^\d+(\.\d+)?$/.test(s)) return parseDateCell(Number(s));
  return null;
}

// ───────── Огнооны арифметик (UTC, IsoDate) ─────────

const DAY = 86400000;
export function isoToDay(d: IsoDate): number {
  const [y, m, dd] = d.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, dd) / DAY);
}
export function dayToIso(n: number): IsoDate {
  return new Date(n * DAY).toISOString().slice(0, 10);
}
export function addDays(d: IsoDate, n: number): IsoDate {
  return dayToIso(isoToDay(d) + n);
}
