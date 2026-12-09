// Огнооны цэвэр функцууд: 'YYYY-MM-DD' (IsoDate) дээр UTC-ээр тооцно — цагийн бүсээс хамаарахгүй.
import type { IsoDate } from '../types/db';

const DAY_MS = 86_400_000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** IsoDate → UTC эхлэлийн ms. Буруу огноо бол алдаа. */
export function toEpochDay(date: IsoDate): number {
  const m = ISO_RE.exec(date);
  if (!m) throw new Error(`Invalid date: ${date}`);
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (fromMs(ms) !== date) throw new Error(`Invalid date: ${date}`);
  return Math.round(ms / DAY_MS);
}

function fromMs(ms: number): IsoDate {
  return new Date(ms).toISOString().slice(0, 10);
}

export function fromEpochDay(day: number): IsoDate {
  return fromMs(day * DAY_MS);
}

export function isIsoDate(v: unknown): v is IsoDate {
  if (typeof v !== 'string') return false;
  try {
    toEpochDay(v);
    return true;
  } catch {
    return false;
  }
}

export function addDays(date: IsoDate, n: number): IsoDate {
  return fromEpochDay(toEpochDay(date) + n);
}

/** b - a (хоногоор) */
export function diffDays(a: IsoDate, b: IsoDate): number {
  return toEpochDay(b) - toEpochDay(a);
}

/** 0 = Ням, 3 = Лхагва, 4 = Пүрэв */
export function weekday(date: IsoDate): number {
  return new Date(toEpochDay(date) * DAY_MS).getUTCDay();
}

/** from..to (хоёулаа орно) */
export function eachDay(from: IsoDate, to: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  for (let d = toEpochDay(from), end = toEpochDay(to); d <= end; d++) out.push(fromEpochDay(d));
  return out;
}

/** Математик mod (сөрөг тоонд эерэг үлдэгдэл) */
export function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

/** Улаанбаатарын (UTC+8) өнөөдрийн огноо */
export function ubToday(now: Date = new Date()): IsoDate {
  return fromMs(now.getTime() + 8 * 3_600_000);
}

/** 'YYYY-MM'-ийн эхний ба сүүлийн өдөр */
export function monthRange(month: string): { from: IsoDate; to: IsoDate } {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) throw new Error(`Invalid month: ${month}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const from = `${m[1]}-${m[2]}-01`;
  const to = fromMs(Date.UTC(y, mo, 0));
  toEpochDay(from);
  return { from, to };
}
