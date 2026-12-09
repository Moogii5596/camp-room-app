// API-ийн нийтлэг HTTP туслахууд (A04 суурь): JSON хариу, алдаа, query/body уншилт, шалгалт.
import type { ApiErrorBody, ApiErrorCode, ConflictBody, ConflictItem } from '../../../src/domain/types/api';
import { isIsoDate } from '../../../src/domain/schedule/dates';

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

const STATUS: Record<Exclude<ApiErrorCode, 'conflict'>, number> = {
  unauthorized: 401,
  validation: 400,
  not_found: 404,
  over_capacity: 422,
  rate_limited: 429,
  internal: 500,
};

/** Handler дотроос `throw new ApiError(...)` → ApiErrorBody хариу. */
export class ApiError extends Error {
  constructor(
    readonly code: Exclude<ApiErrorCode, 'conflict'>,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
  get status() {
    return STATUS[this.code];
  }
  body(): ApiErrorBody {
    return { error: { code: this.code, message: this.message, ...(this.details ? { details: this.details } : {}) } };
  }
}

/** 409 — юу ч бичээгүй; UI шинэ утгыг харуулж «дарах / болих» асууна (PRD §6.1). */
export class ConflictError extends Error {
  constructor(readonly conflicts: ConflictItem[], message = 'Өөр төхөөрөмж саяхан өөрчилсөн байна.') {
    super(message);
  }
  body(): ConflictBody {
    return { error: { code: 'conflict', message: this.message }, conflicts: this.conflicts };
  }
}

export const errorResponse = (e: unknown): Response => {
  if (e instanceof ConflictError) return json(e.body(), 409);
  if (e instanceof ApiError) return json(e.body(), e.status);
  console.error(e);
  return json({ error: { code: 'internal', message: 'Серверийн алдаа.' } } satisfies ApiErrorBody, 500);
};

export const invalid = (message: string, details?: Record<string, unknown>) => new ApiError('validation', message, details);
export const notFound = (message = 'Олдсонгүй.') => new ApiError('not_found', message);

// ── Шалгалт ──

export function reqDate(v: unknown, name: string): string {
  if (!isIsoDate(v)) throw invalid(`${name}: огноо YYYY-MM-DD байна.`);
  return v;
}
export function optDate(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  return reqDate(v, name);
}
export function reqMonth(v: unknown, name = 'month'): string {
  if (typeof v !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) throw invalid(`${name}: сар YYYY-MM байна.`);
  return v;
}
export function reqString(v: unknown, name: string, max = 500): string {
  if (typeof v !== 'string' || !v.trim()) throw invalid(`${name} заавал.`);
  if (v.length > max) throw invalid(`${name} хэт урт.`);
  return v.trim();
}
/** undefined = өгөөгүй; null/'' = цэвэрлэх */
export function optNullableString(v: unknown, name: string, max = 500): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'string') throw invalid(`${name}: текст байна.`);
  if (v.length > max) throw invalid(`${name} хэт урт.`);
  return v.trim() || null;
}
export function reqInt(v: unknown, name: string, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) throw invalid(`${name}: бүхэл тоо (${min}–${max}).`);
  return n;
}
export function optBool(v: unknown, name: string): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') throw invalid(`${name}: true/false.`);
  return v;
}
/** Бичдэг хүсэлтийн `device` (PRD §4.1 — хэн зассан). Хоосон бол 'тодорхойгүй'. */
export function deviceOf(body: { device?: unknown }): string {
  const d = typeof body?.device === 'string' ? body.device.trim() : '';
  if (d.length > 100) throw invalid('device хэт урт.');
  return d || 'тодорхойгүй';
}

/** Query-г бүхэл тоо/огноогоор унших */
export const q = {
  str: (sp: URLSearchParams, k: string) => sp.get(k)?.trim() || undefined,
  int: (sp: URLSearchParams, k: string, min?: number, max?: number) => {
    const v = sp.get(k);
    return v === null || v === '' ? undefined : reqInt(v, k, min, max);
  },
  date: (sp: URLSearchParams, k: string) => optDate(sp.get(k) ?? undefined, k),
  bool: (sp: URLSearchParams, k: string) => {
    const v = sp.get(k);
    if (v === null || v === '') return undefined;
    if (v === 'true' || v === '1') return true;
    if (v === 'false' || v === '0') return false;
    throw invalid(`${k}: true/false.`);
  },
};

// ── Body уншилт ──

/**
 * Body-г stream-ээр уншиж, `maxBytes`-ээс хэтэрмэгц зогсооно (chunked / content-length-гүй үед ч санах ой хязгаартай).
 * Буцаах: байтууд, эсвэл хэтэрсэн бол `null` (дуудагч 413 буцаана). Body алга → хоосон.
 */
export async function readBodyCapped(request: Request, maxBytes: number): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}
