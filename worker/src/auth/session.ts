// HMAC-аар гарын үсэг зурсан session cookie + D1 `sessions` (migration 0005) — logout хийхэд мөрийг устгаж
// токеныг хүчингүй болгоно. SESSION_SECRET-ийг солиход бүх session хүчингүй.
import { AUTH_SESSION_DAYS } from '../../../src/domain/types/auth';
import { b64urlDecode, b64urlEncode, hmacSha256, timingSafeEqual } from './crypto';

/** Local http (localhost) дээр; Secure горимд `__Host-` угтвартай (Secure, Path=/, Domain-гүй байхыг хөтөч шаардана). */
export const SESSION_COOKIE = 'camp_session';
export const SECURE_SESSION_COOKIE = `__Host-${SESSION_COOKIE}`;
export const sessionCookieName = (secure: boolean) => (secure ? SECURE_SESSION_COOKIE : SESSION_COOKIE);
export const SESSION_TTL_S = AUTH_SESSION_DAYS * 24 * 60 * 60;

const randomId = () => b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));

/** `v2.<id>.<exp unix>.<hmac(v2.id.exp)>`; id = 16 санамсаргүй байт (b64url). */
export const createSessionToken = async (secret: string, nowS: number) => {
  const id = randomId();
  const exp = nowS + SESSION_TTL_S;
  const payload = `v2.${id}.${exp}`;
  return { token: `${payload}.${b64urlEncode(await hmacSha256(secret, payload))}`, id, exp };
};

/** Гарын үсэг + хугацаа зөв бол `{ id, exp }`, эс бөгөөс null (хуучин v1 → null). DB-д байгаа эсэхийг тусад нь шалгана. */
export const verifySessionToken = async (
  secret: string,
  token: string,
  nowS: number,
): Promise<{ id: string; exp: number } | null> => {
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'v2' || !/^[\w-]{22}$/.test(parts[1]) || !/^\d+$/.test(parts[2])) return null;
  const exp = Number(parts[2]);
  if (exp <= nowS) return null;
  let sig: Uint8Array;
  try {
    sig = b64urlDecode(parts[3]);
  } catch {
    return null;
  }
  const want = await hmacSha256(secret, `${parts[0]}.${parts[1]}.${parts[2]}`);
  return timingSafeEqual(sig, want) ? { id: parts[1], exp } : null;
};

export interface SessionStore {
  /** Шинэ session; дууссан мөрүүдийг давхар цэвэрлэнэ. */
  create(id: string, exp: number, nowS: number): Promise<void>;
  exists(id: string, nowS: number): Promise<boolean>;
  delete(id: string): Promise<void>;
}

/** D1: `sessions` (migration 0005). Бизнесийн өгөгдөл биш → change_log-д бичихгүй. */
export const d1SessionStore = (db: D1Database): SessionStore => ({
  async create(id, exp, nowS) {
    await db.batch([
      db.prepare('DELETE FROM sessions WHERE exp <= ?').bind(nowS),
      db.prepare('INSERT INTO sessions (id, exp) VALUES (?, ?)').bind(id, exp),
    ]);
  },
  async exists(id, nowS) {
    return (await db.prepare('SELECT 1 AS ok FROM sessions WHERE id = ? AND exp > ?').bind(id, nowS).first()) !== null;
  },
  async delete(id) {
    await db.prepare('DELETE FROM sessions WHERE id = ?').bind(id).run();
  },
});

export const memorySessionStore = (): SessionStore & { size: () => number } => {
  const m = new Map<string, number>();
  return {
    async create(id, exp, nowS) {
      for (const [k, e] of m) if (e <= nowS) m.delete(k);
      m.set(id, exp);
    },
    async exists(id, nowS) {
      return (m.get(id) ?? 0) > nowS;
    },
    async delete(id) {
      m.delete(id);
    },
    size: () => m.size,
  };
};

export const readCookie = (request: Request, name: string): string | null => {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
};

export const sessionCookie = (token: string, maxAgeS: number, secure: boolean) =>
  `${sessionCookieName(secure)}=${token}; Path=/; Max-Age=${maxAgeS}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;

export const clearSessionCookie = (secure: boolean) => sessionCookie('', 0, secure);
