// Төлөвгүй, HMAC-аар гарын үсэг зурсан session cookie. SESSION_SECRET-ийг солиход бүх session хүчингүй.
import { AUTH_SESSION_DAYS } from '../../../src/domain/types/auth';
import { b64urlDecode, b64urlEncode, hmacSha256, timingSafeEqual } from './crypto';

export const SESSION_COOKIE = 'camp_session';
export const SESSION_TTL_S = AUTH_SESSION_DAYS * 24 * 60 * 60;

/** `v1.<exp unix>.<hmac>` */
export const createSessionToken = async (secret: string, nowS: number) => {
  const exp = nowS + SESSION_TTL_S;
  const payload = `v1.${exp}`;
  return { token: `${payload}.${b64urlEncode(await hmacSha256(secret, payload))}`, exp };
};

/** Хүчинтэй бол дуусах хугацааг (unix s), эс бөгөөс null. */
export const verifySessionToken = async (secret: string, token: string, nowS: number): Promise<number | null> => {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1' || !/^\d+$/.test(parts[1])) return null;
  const exp = Number(parts[1]);
  if (exp <= nowS) return null;
  let sig: Uint8Array;
  try {
    sig = b64urlDecode(parts[2]);
  } catch {
    return null;
  }
  const want = await hmacSha256(secret, `${parts[0]}.${parts[1]}`);
  return timingSafeEqual(sig, want) ? exp : null;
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
  `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${maxAgeS}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;

export const clearSessionCookie = (secure: boolean) => sessionCookie('', 0, secure);
