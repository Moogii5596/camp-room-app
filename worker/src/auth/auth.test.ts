import { describe, expect, it } from 'vitest';
import { hashCredentials, verifyCredentials } from './crypto';
import {
  type AuthDeps,
  type AuthEnv,
  CONTENT_SECURITY_POLICY,
  attemptKey,
  guardApi,
  handleAuthRoute,
  withSecurityHeaders,
} from './index';
import { memoryAttemptStore } from './rateLimit';
import { createSessionToken, memorySessionStore, verifySessionToken } from './session';
import { createTurnstileVerifier } from './turnstile';

const BASE = 'https://camp.example';
const SECRET = 'test-session-secret-0123456789abcdef';
const COOKIE = '__Host-camp_session';

const makeEnv = async (): Promise<AuthEnv> => ({
  DB: {} as D1Database,
  AUTH_HASH: await hashCredentials('Admin', 'correct horse battery', 1000),
  SESSION_SECRET: SECRET,
  TURNSTILE_SECRET: 'x',
  TURNSTILE_SITE_KEY: 'site-key',
});

const loginReq = (body: unknown, ip = '1.2.3.4', headers: Record<string, string> = {}, base = BASE) =>
  new Request(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, origin: base, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const good = { username: 'admin', password: 'correct horse battery', turnstile_token: 'ok' };
const bad = { ...good, password: 'wrong' };
const turnstile = async (t: string) => t === 'ok';
const deps = (extra: AuthDeps = {}): AuthDeps => ({
  attempts: memoryAttemptStore(),
  sessions: memorySessionStore(),
  turnstile,
  ...extra,
});
const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0];

describe('crypto', () => {
  it('hash/verify: нэр том жижиг үсэг хамаарахгүй, нууц үг хамаарна', async () => {
    const h = await hashCredentials('Admin', 'pw-1234567890', 1000);
    expect(h).toMatch(/^pbkdf2-sha256\$1000\$/);
    expect(await verifyCredentials(h, ' admin ', 'pw-1234567890')).toBe(true);
    expect(await verifyCredentials(h, 'admin', 'PW-1234567890')).toBe(false);
    expect(await verifyCredentials(h, 'other', 'pw-1234567890')).toBe(false);
    expect(await verifyCredentials('garbage', 'admin', 'pw-1234567890')).toBe(false);
  });
});

describe('session token', () => {
  it('v2: хүчинтэй / хугацаа дууссан / хуурамч / санамсаргүй id', async () => {
    const { token, id, exp } = await createSessionToken(SECRET, 1000);
    expect(token).toMatch(/^v2\.[\w-]{22}\.\d+\.[\w-]+$/);
    expect(exp).toBe(1000 + 30 * 86400);
    expect(await verifySessionToken(SECRET, token, 2000)).toEqual({ id, exp });
    expect(await verifySessionToken(SECRET, token, exp)).toBeNull();
    expect(await verifySessionToken('other-secret', token, 2000)).toBeNull();
    const forged = token.replace(/\.\d+\./, `.${exp + 999}.`);
    expect(await verifySessionToken(SECRET, forged, 2000)).toBeNull();
    // ижил мөчид ч өөр токен (S9)
    expect((await createSessionToken(SECRET, 1000)).token).not.toBe(token);
  });

  it('хуучин v1 токен татгалзана', async () => {
    expect(await verifySessionToken(SECRET, 'v1.9999999999.abc', 1000)).toBeNull();
  });
});

describe('login', () => {
  it('зөв бол 30 хоногийн HttpOnly Secure __Host- cookie, session DB-д бичигдэнэ', async () => {
    const env = await makeEnv();
    const sessions = memorySessionStore();
    const res = (await handleAuthRoute(loginReq(good), env, deps({ sessions, now: () => 1000 })))!;
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toMatch(/^__Host-camp_session=v2\.[\w-]+\.\d+\.[\w-]+; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure$/);
    expect(sessions.size()).toBe(1);
    const body = (await res.json()) as { expires_at: string };
    expect(body.expires_at).toBe(new Date((1000 + 2592000) * 1000).toISOString());
  });

  it('localhost http → camp_session (Secure-гүй)', async () => {
    const env = await makeEnv();
    const res = (await handleAuthRoute(loginReq(good, '1.2.3.4', {}, 'http://localhost:8787'), env, deps()))!;
    expect(res.headers.get('set-cookie')).toMatch(/^camp_session=v2\..*SameSite=Lax$/);
  });

  it('Turnstile амжилтгүй → 403, оролдлого тоологдохгүй', async () => {
    const env = await makeEnv();
    const attempts = memoryAttemptStore();
    const res = (await handleAuthRoute(loginReq({ ...good, turnstile_token: 'bad' }), env, deps({ attempts })))!;
    expect(res.status).toBe(403);
    expect(await attempts.failures('1.2.3.4', 0)).toHaveLength(0);
  });

  it('дутуу талбар → 400; secret алга → 500; JSON биш → 415; хэт том → 413', async () => {
    const env = await makeEnv();
    expect((await handleAuthRoute(loginReq({ username: 'a' }), env, deps()))!.status).toBe(400);
    expect((await handleAuthRoute(loginReq(good), { ...env, AUTH_HASH: undefined }, deps()))!.status).toBe(500);
    expect((await handleAuthRoute(loginReq('a=b', '1.2.3.4', { 'content-type': 'application/x-www-form-urlencoded' }), env, deps()))!.status).toBe(415);
    const big = JSON.stringify({ ...good, username: 'ө'.repeat(3000) }); // 3000 тэмдэгт, 6000+ байт
    expect((await handleAuthRoute(loginReq(big), env, deps()))!.status).toBe(413);
    expect((await handleAuthRoute(loginReq(good, '1.2.3.4', { 'content-length': '5000' }), env, deps()))!.status).toBe(413);
  });

  it('Cloudflare тест Turnstile secret нийтийн https дээр → 500, localhost дээр зөвшөөрнө', async () => {
    const env = { ...(await makeEnv()), TURNSTILE_SECRET: '1x0000000000000000000000000000000AA' };
    expect((await handleAuthRoute(loginReq(good), env, deps()))!.status).toBe(500);
    expect((await handleAuthRoute(loginReq(good, '1.2.3.4', {}, 'http://127.0.0.1:8787'), env, deps()))!.status).toBe(200);
  });

  it('10 минутад 5 буруу → 429 (зөв нууц үгтэй ч), цонх өнгөрвөл дахин болно, бусад IP хөндөгдөхгүй', async () => {
    const env = await makeEnv();
    const attempts = memoryAttemptStore();
    let t = 10_000;
    const d = deps({ attempts, now: () => t });
    for (let i = 0; i < 5; i++, t += 60) {
      expect((await handleAuthRoute(loginReq(bad), env, d))!.status).toBe(401);
    }
    const locked = (await handleAuthRoute(loginReq(good), env, d))!;
    expect(locked.status).toBe(429);
    // 1-р буруу = 10000 → 10600 хүртэл хаалттай; одоо t = 10300
    expect(locked.headers.get('retry-after')).toBe('300');
    expect((await handleAuthRoute(loginReq(good, '5.6.7.8'), env, d))!.status).toBe(200);
    t = 10_601;
    expect((await handleAuthRoute(loginReq(good), env, d))!.status).toBe(200);
    expect(await attempts.failures('1.2.3.4', 0)).toHaveLength(0); // амжилттай бол цэвэрлэнэ
  });

  it('20 зэрэг буруу оролдлого → ≤5 нь 401, бусад 429 (PBKDF2-оос өмнө бүртгэнэ)', async () => {
    const env = await makeEnv();
    const d = deps({ now: () => 50_000 });
    const res = await Promise.all(Array.from({ length: 20 }, () => handleAuthRoute(loginReq(bad), env, d)));
    const codes = res.map((r) => r!.status);
    expect(codes.filter((c) => c === 401).length).toBeLessThanOrEqual(5);
    expect(codes.filter((c) => c !== 401).every((c) => c === 429)).toBe(true);
  });
});

describe('guardApi / me / logout', () => {
  it('cookie-гүй → 401, cookie-тэй → нэвтрүүлнэ, нийтийн зам → нэвтрүүлнэ', async () => {
    const env = await makeEnv();
    const now = 5000;
    const sessions = memorySessionStore();
    expect((await guardApi(new Request(`${BASE}/api/rooms`), env, { now: () => now, sessions }))!.status).toBe(401);
    expect(await guardApi(new Request(`${BASE}/api/health`), env)).toBeNull();
    expect(await guardApi(new Request(`${BASE}/api/auth/me`), env)).toBeNull();
    const { token, id, exp } = await createSessionToken(SECRET, now);
    const authed = new Request(`${BASE}/api/rooms`, { headers: { cookie: `x=1; ${COOKIE}=${token}` } });
    // гарын үсэг зөв ч DB-д алга → 401
    expect((await guardApi(authed, env, { now: () => now, sessions }))!.status).toBe(401);
    await sessions.create(id, exp, now);
    expect(await guardApi(authed, env, { now: () => now, sessions })).toBeNull();
  });

  it('CSRF: өөр Origin / sec-fetch-site cross-site / хоёулаа алга → 403', async () => {
    const env = await makeEnv();
    const post = (headers: Record<string, string>) =>
      new Request(`${BASE}/api/auth/logout`, { method: 'POST', headers });
    expect((await guardApi(post({ origin: 'https://evil.example' }), env))!.status).toBe(403);
    expect((await guardApi(post({ origin: BASE, 'sec-fetch-site': 'cross-site' }), env))!.status).toBe(403);
    expect((await guardApi(post({ 'sec-fetch-site': 'same-site' }), env))!.status).toBe(403);
    expect((await guardApi(post({}), env))!.status).toBe(403);
    expect((await guardApi(post({ origin: 'null' }), env))!.status).toBe(403);
    expect(await guardApi(post({ origin: BASE }), env)).toBeNull();
    expect(await guardApi(post({ origin: BASE, 'sec-fetch-site': 'same-origin' }), env)).toBeNull();
    expect(await guardApi(post({ 'sec-fetch-site': 'same-origin' }), env)).toBeNull();
    // GET-д хамаарахгүй
    expect(await guardApi(new Request(`${BASE}/api/auth/me`, { headers: { origin: 'https://evil.example' } }), env)).toBeNull();
  });

  it('me: нэвтрээгүй/нэвтэрсэн; logout → session устаж, хуучин cookie 401', async () => {
    const env = await makeEnv();
    const d = deps();
    const me1 = await (await handleAuthRoute(new Request(`${BASE}/api/auth/me`), env, d))!.json();
    expect(me1).toEqual({ authenticated: false, turnstile_site_key: 'site-key' });
    const cookie = cookieOf((await handleAuthRoute(loginReq(good), env, d))!);
    const me = (c: string) => handleAuthRoute(new Request(`${BASE}/api/auth/me`, { headers: { cookie: c } }), env, d);
    expect(((await (await me(cookie))!.json()) as { authenticated: boolean }).authenticated).toBe(true);
    const out = (await handleAuthRoute(new Request(`${BASE}/api/auth/logout`, { method: 'POST', headers: { cookie } }), env, d))!;
    expect(out.headers.get('set-cookie')).toMatch(/^__Host-camp_session=; Path=\/; Max-Age=0; HttpOnly/);
    expect(((await (await me(cookie))!.json()) as { authenticated: boolean }).authenticated).toBe(false);
    const replay = new Request(`${BASE}/api/rooms`, { headers: { cookie } });
    expect((await guardApi(replay, env, d))!.status).toBe(401);
  });

  it('хамгаалалтын толгой: noindex, permissions-policy, HSTS (https л), CSP (HTML л)', () => {
    const html = new Response('<html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
    const h = withSecurityHeaders(html, new Request(`${BASE}/`)).headers;
    expect(h.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(h.get('permissions-policy')).toBe('camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    expect(h.get('strict-transport-security')).toBe('max-age=31536000');
    expect(h.get('content-security-policy')).toBe(CONTENT_SECURITY_POLICY);
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'");
    const api = withSecurityHeaders(new Response('{}', { headers: { 'content-type': 'application/json' } }), new Request('http://localhost:8787/api/x')).headers;
    expect(api.get('content-security-policy')).toBeNull();
    expect(api.get('strict-transport-security')).toBeNull();
  });

  it('IPv6 /64-ээр тоолно, IPv4 хэвээр', () => {
    expect(attemptKey('1.2.3.4')).toBe('1.2.3.4');
    expect(attemptKey('2001:db8:0:1:aaaa::1')).toBe('2001:db8:0:1::/64');
    expect(attemptKey('2001:0db8:0000:0001:ffff:ffff:ffff:ffff')).toBe('2001:db8:0:1::/64');
    expect(attemptKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(attemptKey('::1')).toBe('0:0:0:0::/64');
  });

  it('Secure: localhost http-д л орхино', async () => {
    const env = await makeEnv();
    const out = (u: string) => handleAuthRoute(new Request(`${u}/api/auth/logout`, { method: 'POST' }), env, deps());
    expect((await out('http://camp.example'))!.headers.get('set-cookie')).toMatch(/; Secure$/);
    expect((await out('http://localhost:8787'))!.headers.get('set-cookie')).not.toMatch(/Secure/);
  });
});

describe('turnstile siteverify', () => {
  const fake = (data: unknown) => (async () => new Response(JSON.stringify(data))) as unknown as typeof fetch;
  const expect_ = { hostname: 'camp.example' };
  it('бодит secret: hostname ба action=login шаардана', async () => {
    const ok = { success: true, hostname: 'camp.example', action: 'login' };
    expect(await createTurnstileVerifier('real', fake(ok))('t', null, expect_)).toBe(true);
    expect(await createTurnstileVerifier('real', fake({ ...ok, hostname: 'evil.example' }))('t', null, expect_)).toBe(false);
    expect(await createTurnstileVerifier('real', fake({ ...ok, action: 'other' }))('t', null, expect_)).toBe(false);
    expect(await createTurnstileVerifier('real', fake({ ...ok, success: false }))('t', null, expect_)).toBe(false);
  });
  it('тест secret: dummy hostname, action-гүй ч давна', async () => {
    const r = { success: true, hostname: 'example.com' };
    expect(await createTurnstileVerifier('1x0000000000000000000000000000000AA', fake(r))('t', null, expect_)).toBe(true);
  });
});
