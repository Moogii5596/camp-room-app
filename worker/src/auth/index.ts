// Нэвтрэлт (A01-2, PRD §4.1): /api/auth/*, session шалгалт, Origin шалгалт, noindex толгой.
import type { AuthErrorBody, AuthErrorCode, LoginRequest, LoginResponse, LogoutResponse, MeResponse } from '../../../src/domain/types/auth';
import { verifyCredentials } from './crypto';
import { type AttemptStore, d1AttemptStore, lockedFor } from './rateLimit';
import { AUTH_FAILURE_WINDOW_S } from '../../../src/domain/types/auth';
import {
  SESSION_COOKIE,
  SESSION_TTL_S,
  clearSessionCookie,
  createSessionToken,
  readCookie,
  sessionCookie,
  verifySessionToken,
} from './session';
import { type TurnstileVerifier, createTurnstileVerifier } from './turnstile';

/** Secret-ууд: `wrangler secret put` (prod), `.dev.vars` (local). Кодонд, commit-д ✖. */
export interface AuthEnv {
  DB: D1Database;
  /** `node scripts/auth/hash-password.mjs`-ийн гаралт (нэр+нууц үгийн PBKDF2). */
  AUTH_HASH?: string;
  /** Cookie-д гарын үсэг зурах санамсаргүй ≥32 тэмдэгт. */
  SESSION_SECRET?: string;
  TURNSTILE_SECRET?: string;
  /** Нийтэд ил (wrangler.toml [vars] эсвэл .dev.vars). */
  TURNSTILE_SITE_KEY?: string;
}

export interface AuthDeps {
  now?: () => number; // unix s
  attempts?: AttemptStore;
  turnstile?: TurnstileVerifier;
}

const PUBLIC_API = new Set(['/api/health', '/api/auth/login', '/api/auth/logout', '/api/auth/me']);
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const MESSAGES: Record<AuthErrorCode, string> = {
  unauthorized: 'Нэвтрээгүй байна.',
  invalid_credentials: 'Нэр эсвэл нууц үг буруу.',
  turnstile_failed: 'Робот шалгалт амжилтгүй. Дахин оролдоно уу.',
  forbidden_origin: 'Зөвшөөрөгдөөгүй эх сурвалж.',
  rate_limited: 'Олон удаа буруу оролдсон. Түр хүлээгээд дахин оролдоно уу.',
  validation: 'Нэр, нууц үг, робот шалгалт шаардлагатай.',
  internal: 'Нэвтрэлтийн тохиргоо дутуу байна.',
};

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

export const authError = (code: AuthErrorCode, status: number, extra: Record<string, string> = {}, retry?: number) =>
  json(
    { error: { code, message: MESSAGES[code], ...(retry ? { details: { retry_after_s: retry } } : {}) } } satisfies AuthErrorBody,
    status,
    extra,
  );

const clientIp = (request: Request) =>
  request.headers.get('cf-connecting-ip') ?? request.headers.get('x-real-ip') ?? 'unknown';

const isSecure = (request: Request) => new URL(request.url).protocol === 'https:';

const nowS = () => Math.floor(Date.now() / 1000);

/** Session хүчинтэй бол дуусах хугацаа (unix s), эс бөгөөс null. */
export const sessionExpiry = async (request: Request, env: AuthEnv, now: number): Promise<number | null> => {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || !env.SESSION_SECRET) return null;
  return verifySessionToken(env.SESSION_SECRET, token, now);
};

const login = async (request: Request, env: AuthEnv, deps: AuthDeps): Promise<Response> => {
  if (!env.AUTH_HASH || !env.SESSION_SECRET || !env.TURNSTILE_SECRET) return authError('internal', 500);
  const now = (deps.now ?? nowS)();
  const ip = clientIp(request);
  const attempts = deps.attempts ?? d1AttemptStore(env.DB);

  const wait = await lockedFor(attempts, ip, now);
  if (wait > 0) return authError('rate_limited', 429, { 'retry-after': String(wait) }, wait);

  let body: Partial<LoginRequest>;
  try {
    body = (await request.json()) as Partial<LoginRequest>;
  } catch {
    return authError('validation', 400);
  }
  const { username, password, turnstile_token } = body ?? {};
  if (
    typeof username !== 'string' || !username.trim() || username.length > 200 ||
    typeof password !== 'string' || !password || password.length > 500 ||
    typeof turnstile_token !== 'string' || !turnstile_token
  ) {
    return authError('validation', 400);
  }

  const turnstile = deps.turnstile ?? createTurnstileVerifier(env.TURNSTILE_SECRET);
  if (!(await turnstile(turnstile_token, ip === 'unknown' ? null : ip))) return authError('turnstile_failed', 403);

  if (!(await verifyCredentials(env.AUTH_HASH, username, password))) {
    await attempts.recordFailure(ip, now, now - AUTH_FAILURE_WINDOW_S);
    return authError('invalid_credentials', 401);
  }

  await attempts.clear(ip);
  const { token, exp } = await createSessionToken(env.SESSION_SECRET, now);
  return json({ ok: true, expires_at: new Date(exp * 1000).toISOString() } satisfies LoginResponse, 200, {
    'set-cookie': sessionCookie(token, SESSION_TTL_S, isSecure(request)),
  });
};

/** `/api/auth/*` бол хариу, эс бөгөөс null. */
export const handleAuthRoute = async (
  request: Request,
  env: AuthEnv,
  deps: AuthDeps = {},
): Promise<Response | null> => {
  const { pathname } = new URL(request.url);
  const m = request.method;
  if (pathname === '/api/auth/login' && m === 'POST') return login(request, env, deps);
  if (pathname === '/api/auth/logout' && m === 'POST') {
    return json({ ok: true } satisfies LogoutResponse, 200, { 'set-cookie': clearSessionCookie(isSecure(request)) });
  }
  if (pathname === '/api/auth/me' && m === 'GET') {
    const exp = await sessionExpiry(request, env, (deps.now ?? nowS)());
    const res: MeResponse = {
      authenticated: exp !== null,
      ...(exp !== null ? { expires_at: new Date(exp * 1000).toISOString() } : {}),
      turnstile_site_key: env.TURNSTILE_SITE_KEY || null,
    };
    return json(res);
  }
  if (pathname.startsWith('/api/auth/')) return json({ error: { code: 'not_found', message: 'Олдсонгүй.' } }, 404);
  return null;
};

/**
 * `/api/*` хамгаалалт. Зөвшөөрвөл null, эс бөгөөс 401/403 хариу.
 * - Бичдэг хүсэлтэд `Origin` өөр домэйн бол 403 (CSRF; cookie SameSite=Lax-тай давхар).
 * - `PUBLIC_API`-ээс бусад нь хүчинтэй session шаардана.
 */
export const guardApi = async (request: Request, env: AuthEnv, deps: AuthDeps = {}): Promise<Response | null> => {
  const url = new URL(request.url);
  if (WRITE_METHODS.has(request.method)) {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return authError('forbidden_origin', 403);
  }
  if (PUBLIC_API.has(url.pathname)) return null;
  const exp = await sessionExpiry(request, env, (deps.now ?? nowS)());
  return exp === null ? authError('unauthorized', 401) : null;
};

export const ROBOTS_TXT = 'User-agent: *\nDisallow: /\n';

/** Бүх хариунд хайлтаас нуух + үндсэн хамгаалалтын толгой. */
export const withSecurityHeaders = (res: Response): Response => {
  const out = new Response(res.body, res);
  out.headers.set('x-robots-tag', 'noindex, nofollow');
  out.headers.set('x-content-type-options', 'nosniff');
  out.headers.set('referrer-policy', 'same-origin');
  out.headers.set('x-frame-options', 'DENY');
  return out;
};
