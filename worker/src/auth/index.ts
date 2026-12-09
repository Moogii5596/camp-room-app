// Нэвтрэлт (A01-2, PRD §4.1): /api/auth/*, session шалгалт, Origin шалгалт, noindex толгой.
import type { AuthErrorBody, AuthErrorCode, LoginRequest, LoginResponse, LogoutResponse, MeResponse } from '../../../src/domain/types/auth';
import { readBodyCapped } from '../api/http';
import { verifyCredentials } from './crypto';
import { type AttemptStore, d1AttemptStore, lockedFor, recordAttempt } from './rateLimit';
import {
  SESSION_TTL_S,
  type SessionStore,
  clearSessionCookie,
  createSessionToken,
  d1SessionStore,
  readCookie,
  sessionCookie,
  sessionCookieName,
  verifySessionToken,
} from './session';
import { type TurnstileVerifier, createTurnstileVerifier, isTestTurnstileSecret } from './turnstile';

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
  /** '1' = нийтийн хаяг дээр Cloudflare-ийн тест Turnstile түлхүүрийг зөвшөөрнө (зөвхөн түр туршилтад; анхдагч унтраалттай). */
  TURNSTILE_ALLOW_TEST?: string;
}

export interface AuthDeps {
  now?: () => number; // unix s
  attempts?: AttemptStore;
  sessions?: SessionStore;
  turnstile?: TurnstileVerifier;
}

/** Login body-ийн дээд хэмжээ (байт) */
export const LOGIN_MAX_BYTES = 4096;

const PUBLIC_API = new Set(['/api/health', '/api/auth/login', '/api/auth/logout', '/api/auth/me']);
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const MESSAGES: Record<AuthErrorCode, string> = {
  unauthorized: 'Нэвтрээгүй байна.',
  invalid_credentials: 'Нэр эсвэл нууц үг буруу.',
  turnstile_failed: 'Робот шалгалт амжилтгүй. Дахин оролдоно уу.',
  forbidden_origin: 'Зөвшөөрөгдөөгүй эх сурвалж.',
  rate_limited: 'Олон удаа буруу оролдсон. Түр хүлээгээд дахин оролдоно уу.',
  validation: 'Нэр, нууц үг, робот шалгалт шаардлагатай.',
  too_large: 'Хүсэлт хэт том.',
  unsupported_media_type: 'Хүсэлт JSON байх ёстой.',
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

/**
 * Оролдлогын түлхүүр. IPv6-д нэг хэрэглэгч ихэвчлэн бүтэн /64-тэй тул хаягаа сольж хязгаарыг
 * тойрохоос сэргийлж /64 угтвараар тоолно. Prod-д `cf-connecting-ip`-г Cloudflare өөрөө тавина.
 */
export const attemptKey = (ip: string): string => {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('%')[0].split('::');
  const left = head ? head.split(':') : [];
  const right = tail === undefined ? [] : tail ? tail.split(':') : [];
  const groups =
    tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
};

const clientIp = (request: Request) =>
  request.headers.get('cf-connecting-ip') ?? request.headers.get('x-real-ip') ?? 'unknown';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const isLocalHost = (url: URL) => LOCAL_HOSTS.includes(url.hostname);

/** Secure-г үндсэндээ тавина; зөвхөн local http (localhost/127.0.0.1) дээр орхино. */
const isSecure = (request: Request) => {
  const url = new URL(request.url);
  return url.protocol === 'https:' || !isLocalHost(url);
};

const nowS = () => Math.floor(Date.now() / 1000);
const sessionsOf = (env: AuthEnv, deps: AuthDeps) => deps.sessions ?? d1SessionStore(env.DB);

/** Cookie-ийн гарын үсэг + хугацаа зөв бол `{ id, exp }` (DB шалгахгүй). */
const signedSession = async (request: Request, env: AuthEnv, now: number) => {
  const token = readCookie(request, sessionCookieName(isSecure(request)));
  if (!token || !env.SESSION_SECRET) return null;
  return verifySessionToken(env.SESSION_SECRET, token, now);
};

/** Session хүчинтэй (гарын үсэг + D1 `sessions`-д байгаа) бол дуусах хугацаа (unix s), эс бөгөөс null. */
export const sessionExpiry = async (request: Request, env: AuthEnv, now: number, deps: AuthDeps = {}): Promise<number | null> => {
  const s = await signedSession(request, env, now);
  if (!s) return null;
  return (await sessionsOf(env, deps).exists(s.id, now)) ? s.exp : null;
};

const login = async (request: Request, env: AuthEnv, deps: AuthDeps): Promise<Response> => {
  if (!env.AUTH_HASH || !env.SESSION_SECRET || !env.TURNSTILE_SECRET) return authError('internal', 500);
  const url = new URL(request.url);
  // Тест secret (үргэлж давна) нийтийн https домэйн дээр → тохиргооны алдаа, нэвтрүүлэхгүй
  if (url.protocol === 'https:' && !isLocalHost(url) && isTestTurnstileSecret(env.TURNSTILE_SECRET) && env.TURNSTILE_ALLOW_TEST !== '1') {
    console.error('TURNSTILE_SECRET is a Cloudflare test key on a public host');
    return authError('internal', 500);
  }
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    return authError('unsupported_media_type', 415);
  }
  if (Number(request.headers.get('content-length') ?? 0) > LOGIN_MAX_BYTES) return authError('too_large', 413);

  const now = (deps.now ?? nowS)();
  const ip = clientIp(request);
  const key = attemptKey(ip);
  const attempts = deps.attempts ?? d1AttemptStore(env.DB);

  const locked = await lockedFor(attempts, key, now);
  if (locked > 0) return authError('rate_limited', 429, { 'retry-after': String(locked) }, locked);

  let body: Partial<LoginRequest>;
  try {
    const buf = await readBodyCapped(request, LOGIN_MAX_BYTES);
    if (!buf) return authError('too_large', 413);
    body = JSON.parse(new TextDecoder().decode(buf)) as Partial<LoginRequest>;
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
  if (!(await turnstile(turnstile_token, ip === 'unknown' ? null : ip, { hostname: url.hostname }))) {
    return authError('turnstile_failed', 403);
  }

  // PBKDF2-оос ӨМНӨ бүртгэж тоолно (зэрэг хүсэлтийн race-ээс сэргийлнэ); амжилттай бол доор цэвэрлэнэ
  const wait = await recordAttempt(attempts, key, now);
  if (wait > 0) return authError('rate_limited', 429, { 'retry-after': String(wait) }, wait);

  if (!(await verifyCredentials(env.AUTH_HASH, username, password))) return authError('invalid_credentials', 401);

  await attempts.clear(key);
  const { token, id, exp } = await createSessionToken(env.SESSION_SECRET, now);
  await sessionsOf(env, deps).create(id, exp, now);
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
    const s = await signedSession(request, env, (deps.now ?? nowS)());
    if (s) await sessionsOf(env, deps).delete(s.id);
    return json({ ok: true } satisfies LogoutResponse, 200, { 'set-cookie': clearSessionCookie(isSecure(request)) });
  }
  if (pathname === '/api/auth/me' && m === 'GET') {
    const exp = await sessionExpiry(request, env, (deps.now ?? nowS)(), deps);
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
 * - Бичдэг хүсэлт (login/logout орно; CSRF, cookie SameSite=Lax-тай давхар) → 403, хэрэв:
 *   `Sec-Fetch-Site` байгаа ба `same-origin` биш; `Origin` өөр домэйн; эсвэл хоёулаа алга
 *   (орчин үеийн хөтөч бичих fetch-д Origin үргэлж илгээнэ; Node скрипт `Origin: <BASE>` илгээнэ).
 * - `PUBLIC_API`-ээс бусад нь хүчинтэй session шаардана.
 */
export const guardApi = async (request: Request, env: AuthEnv, deps: AuthDeps = {}): Promise<Response | null> => {
  const url = new URL(request.url);
  if (WRITE_METHODS.has(request.method)) {
    const origin = request.headers.get('origin');
    const site = request.headers.get('sec-fetch-site');
    if (site !== null && site !== 'same-origin') return authError('forbidden_origin', 403);
    if (origin !== null && origin !== url.origin) return authError('forbidden_origin', 403);
    if (origin === null && site === null) return authError('forbidden_origin', 403);
  }
  if (PUBLIC_API.has(url.pathname)) return null;
  const exp = await sessionExpiry(request, env, (deps.now ?? nowS)(), deps);
  return exp === null ? authError('unauthorized', 401) : null;
};

export const ROBOTS_TXT = 'User-agent: *\nDisallow: /\n';

/** HTML хуудасны CSP. Turnstile: script + iframe challenges.cloudflare.com; 'unsafe-inline' = SW бүртгэлийн inline
 *  script (+html.tsx) ба react-native-web-ийн inline style. */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  'frame-src https://challenges.cloudflare.com',
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=()';

/** Бүх хариунд хайлтаас нуух + үндсэн хамгаалалтын толгой (HSTS — https үед; CSP — HTML хариунд). */
export const withSecurityHeaders = (res: Response, request?: Request): Response => {
  const out = new Response(res.body, res);
  out.headers.set('x-robots-tag', 'noindex, nofollow');
  out.headers.set('x-content-type-options', 'nosniff');
  out.headers.set('referrer-policy', 'same-origin');
  out.headers.set('x-frame-options', 'DENY');
  out.headers.set('permissions-policy', PERMISSIONS_POLICY);
  if (request && new URL(request.url).protocol === 'https:') out.headers.set('strict-transport-security', 'max-age=31536000');
  if ((out.headers.get('content-type') ?? '').toLowerCase().startsWith('text/html')) {
    out.headers.set('content-security-policy', CONTENT_SECURITY_POLICY);
  }
  return out;
};
