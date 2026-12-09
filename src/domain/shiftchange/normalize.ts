// Ээлж солилцооны файлын нүд хэвшүүлэгч (PRD §2.7, §2.8, §2.5). Цэвэр TS.
import type { IsoDate } from '../types/api';

/** Нүдний түүхий утгыг trim хийсэн текст болгоно; хоосон → null. */
export function cellText(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
}

const NO_ID_MARKER = /^(new|шинэ|харуул)/i;

/**
 * PRD §2.8: ID-г хэвшүүлнэ. Тоо (2103), текст ('02103'), угтвартай ('X17169') — зөвхөн цифрийг үлдээнэ.
 * Цифргүй (NEW, ШИНЭ, Харуул) / хоосон → null (овог + нэрээр тааруулна).
 */
export function normalizeEmpCode(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? String(Math.trunc(v)) : null;
  // «NEW11.11», «Шинэ 11/04» — шинэ ажилтны тэмдэг + огноо, ID биш
  if (NO_ID_MARKER.test(String(v).trim())) return null;
  const digits = String(v).replace(/\D/g, '');
  return digits === '' ? null : digits;
}

/** Харьцуулах түлхүүр: эхний тэггүй (2103 = 02103). */
export function empCodeKey(code: string | null): string | null {
  if (code == null) return null;
  const k = code.replace(/^0+/, '');
  return k === '' ? '0' : k;
}

/** Нэрийн нэг хэсгийг харьцуулах хэлбэрт: жижиг үсэг, цифр/тэмдэгт хасна (жнь «Сансархишиг 940» = «Сансархишиг»). */
const namePart = (s: string | null) =>
  (s ?? '')
    .toLocaleLowerCase('mn')
    .replace(/[^\p{L}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Овог + нэрийн харьцуулах түлхүүр. */
export function nameKey(surname: string | null, name: string | null): string {
  return `${namePart(surname)}|${namePart(name)}`;
}

const CYR_TO_LAT: Record<string, string> = { А: 'A', В: 'B', С: 'C', Е: 'E', О: 'O', Р: 'P', Т: 'T', Х: 'X', Н: 'H', М: 'M', К: 'K' };

/** PRD §2.5: том/жижиг үсэг ялгахгүй (Bus=BUS), кирилл «В»→B. Хоосон → null. */
export function normalizeShiftCode(v: unknown): string | null {
  const s = cellText(v);
  if (s == null) return null;
  return s
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[А-ЯЁ]/g, (ch) => CYR_TO_LAT[ch] ?? ch);
}

export type ShiftChangeNote = 'R1' | 'R2' | 'R3' | 'D1' | 'D2' | 'D3' | 'OVERTIME';

const NOTE_CYR: Record<string, string> = { Р: 'R', Д: 'D', О: 'O', Т: 'T', Е: 'E' };

/** note баганыг хэвшүүлнэ: 'r1 ' → 'R1', кирилл 'Р2' → 'R2', 'Overtime' / 'OT' → 'OVERTIME'. Танигдаагүй → null. */
export function normalizeNote(v: unknown): ShiftChangeNote | null {
  const t = cellText(v);
  if (t == null) return null;
  const s = t.toUpperCase().replace(/\s+/g, '').replace(/[А-ЯЁ]/g, (ch) => NOTE_CYR[ch] ?? ch);
  if (/^[RD][123]$/.test(s)) return s as ShiftChangeNote;
  if (s === 'OVERTIME' || s === 'OT' || s === 'OVER-TIME' || s === 'OVER_TIME') return 'OVERTIME';
  return null;
}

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
  const ms = Math.round((Math.floor(serial) - 25569) * 86400000); // 25569 = 1970-01-01
  const dt = new Date(ms);
  return validYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * PRD §2.7 date багана: 20261111 (тоо/текст), Excel огноо (серийн дугаар эсвэл Date),
 * '2026-11-11', '2026.11.11', '2026/11/11'. Танихгүй → null.
 */
export function parseDateCell(v: unknown): IsoDate | null {
  if (v == null) return null;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    // SheetJS cellDates: орон нутгийн шөнө дунд → UTC-д хагас өдөр нэмж бүтэн өдрийг авна
    const t = new Date(v.getTime() + 12 * 3600000);
    return validYmd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  if (typeof v === 'number') {
    if (v >= 19000101 && v <= 22001231 && Number.isInteger(v)) {
      return validYmd(Math.floor(v / 10000), Math.floor(v / 100) % 100, v % 100);
    }
    return excelSerialToIso(v);
  }
  const s = String(v).trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return validYmd(+m[1], +m[2], +m[3]);
  m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(s);
  if (m) return validYmd(+m[1], +m[2], +m[3]);
  if (/^\d+(\.\d+)?$/.test(s)) return parseDateCell(Number(s));
  return null;
}

/**
 * Утас: нэг нүдэнд олон (мөр шилжилт, таслал, зай) → '99054659, 89061343'. Хоосон → null.
 */
export function normalizePhone(v: unknown): string | null {
  if (v == null) return null;
  const s = typeof v === 'number' ? String(Math.trunc(v)) : String(v);
  const parts = s
    .split(/[\r\n,;/]+|\s{1,}(?=\+?\d)/)
    .map((p) => p.replace(/[^\d+]/g, ''))
    .filter((p) => p.replace(/\D/g, '').length > 0);
  const uniq = [...new Set(parts)];
  return uniq.length ? uniq.join(', ') : null;
}

/** Өрөөний дугаар: 912, '912 ', 912.0 → '912'. Хоосон → null. */
export function normalizeRoom(v: unknown): string | null {
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.trunc(v)) : null;
  const s = cellText(v);
  return s == null ? null : s.replace(/\s+/g, '');
}
