// Ирц / ээлж солилцооны файлын утгыг хэвшүүлэх (PRD §2.4, §2.5, §2.8). Цэвэр TS.

/** Кирилл үсэг → харагдах байдлаараа ижил латин үсэг (ээлжийн код: «В» → «B»). */
const CYR_LOOKALIKE: Record<string, string> = {
  А: 'A', В: 'B', С: 'C', Е: 'E', Н: 'H', К: 'K', М: 'M', О: 'O', Р: 'P', Т: 'T', Х: 'X',
};

/** Өдрийн кодод монгол гарнаас бичигдэх магадлалтай үсэг: «Р1» → R1, «Д1» → D1. */
const CYR_STAY: Record<string, string> = { Р: 'R', Д: 'D' };

/** Хоосон зайг шахаж, захыг тайрна. Хоосон → null. */
export function cleanText(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).replace(/[\s ​]+/g, ' ').trim();
  return s === '' ? null : s;
}

export interface NormalizedEmpCode {
  /** Хэвшүүлсэн ID (зөвхөн цифр, эхний тэг хадгалагдана); null = ID-гүй */
  emp_code: string | null;
  /** Файлд бичигдсэн хэлбэр нь emp_code-оос өөр бол (бүлгийн тэмдэг, угтвар) */
  raw_id: string | null;
}

/**
 * PRD §2.8: тоо (2103), текст («02103»), угтвартай (S18408, X17169) — бүгд ID.
 * Хоосон зай, угтвар үсгийг (1–2 латин үсэг) хаяж зөвхөн цифр.
 * Цифргүй эсвэл бүлгийн тэмдэг (NEW10.28, ШИНЭ, Харуул) → ID-гүй, тэмдэг raw_id-д.
 */
export function normalizeEmpCode(value: unknown): NormalizedEmpCode {
  if (value == null) return { emp_code: null, raw_id: null };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { emp_code: null, raw_id: String(value) };
    if (Number.isInteger(value) && value >= 0) return { emp_code: String(value), raw_id: null };
    return { emp_code: null, raw_id: String(value) };
  }
  const raw = cleanText(value);
  if (raw == null) return { emp_code: null, raw_id: null };
  const compact = raw.replace(/\s+/g, '');
  const m = /^([A-Za-z]{1,2})?(\d+)$/.exec(compact);
  if (m) return { emp_code: m[2], raw_id: m[2] === raw ? null : raw };
  return { emp_code: null, raw_id: raw };
}

/**
 * ID нүдний утга: тоон нүдийг форматаар угтвар/тэгтэй харуулсан бол (w = «02103», «X17169») түүнийг,
 * үгүй бол бодит утгыг (normalizeEmpCode-д өгнө). Ирц ба ээлж солилцооны уншигч хоёулаа.
 */
export function idCellValue(v: unknown, w?: string | null): unknown {
  if (typeof v === 'number' && w && /^[A-Za-z]{0,2}\d+$/.test(w.trim())) return w.trim();
  return v;
}

/** Харьцуулах түлхүүр: эхний тэггүй (2103 = 02103). «0000» → «0». */
export function empCodeKey(code: string | null | undefined): string | null {
  if (code == null) return null;
  const d = String(code).replace(/\D/g, '');
  if (d === '') return null;
  return d.replace(/^0+(?=\d)/, '');
}

/** Овог + нэрээр тааруулах түлхүүр (жижиг үсэг, нэг зай). */
export function nameKey(surname: string | null | undefined, name: string | null | undefined): string | null {
  const s = [surname, name]
    .map((x) => cleanText(x)?.toLocaleLowerCase('mn') ?? '')
    .filter((x) => x !== '')
    .join(' ');
  return s === '' ? null : s;
}

/** Ээлж / ангиллын код (§2.5): том үсэг, кирилл → латин (В→B), Bus=BUS, New=NEW. Хоосон → null. */
export function normalizeShiftCode(value: unknown): string | null {
  const s = cleanText(value);
  if (s == null) return null;
  return [...s.replace(/\s+/g, '').toUpperCase()].map((ch) => CYR_LOOKALIKE[ch] ?? ch).join('');
}

/** Өдрийн код (§2.2): том үсэг, «Р1»/«Д1» → R1/D1. Хоосон → null. */
export function normalizeStayCode(value: unknown): string | null {
  const s = cleanText(value);
  if (s == null) return null;
  return [...s.replace(/\s+/g, '').toUpperCase()].map((ch) => CYR_STAY[ch] ?? CYR_LOOKALIKE[ch] ?? ch).join('');
}

export interface NormalizedRoom {
  /** Танигдсан өрөөний дугаар; null = өрөөгүй */
  room_no: string | null;
  /** Танигдаагүй утга (рбарам) */
  raw_room: string | null;
}

/** Өрөө (§2.4): цифрээр эхэлсэн дугаар (101, 924, 101A) → room_no; бусад текст → raw_room. */
export function normalizeRoom(value: unknown): NormalizedRoom {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value > 0 ? { room_no: String(value), raw_room: null } : { room_no: null, raw_room: String(value) };
  }
  const s = cleanText(value);
  if (s == null) return { room_no: null, raw_room: null };
  const compact = s.replace(/\s+/g, '').toUpperCase();
  if (/^\d+[A-Z]?$/.test(compact)) return { room_no: compact.replace(/^0+(?=\d)/, ''), raw_room: null };
  return { room_no: null, raw_room: s };
}
