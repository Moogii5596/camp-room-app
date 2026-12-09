import { describe, expect, it } from 'vitest';
import { hashCredentials, verifyCredentials } from './crypto';
import { type AuthEnv, attemptKey, guardApi, handleAuthRoute, withSecurityHeaders } from './index';
import { memoryAttemptStore } from './rateLimit';
import { createSessionToken, verifySessionToken } from './session';

const BASE = 'https://camp.example';
const SECRET = 'test-session-secret-0123456789abcdef';

const makeEnv = async (): Promise<AuthEnv> => ({
  DB: {} as D1Database,
  AUTH_HASH: await hashCredentials('Admin', 'correct horse battery', 1000),
  SESSION_SECRET: SECRET,
  TURNSTILE_SECRET: 'x',
  TURNSTILE_SITE_KEY: 'site-key',
});

const loginReq = (body: unknown, ip = '1.2.3.4', headers: Record<string, string> = {}) =>
  new Request(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, ...headers },
    body: JSON.stringify(body),
  });

const good = { username: 'admin', password: 'correct horse battery', turnstile_token: 'ok' };
const bad = { ...good, password: 'wrong' };
const turnstile = async (t: string) => t === 'ok';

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
  it('хүчинтэй / хугацаа дууссан / хуурамч', async () => {
    const { token, exp } = await createSessionToken(SECRET, 1000);
    expect(exp).toBe(1000 + 30 * 86400);
    expect(await verifySessionToken(SECRET, token, 2000)).toBe(exp);
    expect(await verifySessionToken(SECRET, token, exp)).toBeNull();
    expect(await verifySessionToken('other-secret', token, 2000)).toBeNull();
    const forged = token.replace(/^v1\.\d+/, `v1.${exp + 999}`);
    expect(await verifySessionToken(SECRET, forged, 2000)).toBeNull();
  });
});

describe('login', () => {
  it('зөв бол 30 хоногийн HttpOnly Secure cookie', async () => {
    const env = await makeEnv();
    const res = (await handleAuthRoute(loginReq(good), env, { attempts: memoryAttemptStore(), turnstile, now: () => 1000 }))!;
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toMatch(/^camp_session=v1\.\d+\.[\w-]+; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure$/);
    const body = (await res.json()) as { expires_at: string };
    expect(body.expires_at).toBe(new Date((1000 + 2592000) * 1000).toISOString());
  });

  it('Turnstile амжилтгүй → 403, оролдлого тоологдохгүй', async () => {
    const env = await makeEnv();
    const attempts = memoryAttemptStore();
    const res = (await handleAuthRoute(loginReq({ ...good, turnstile_token: 'bad' }), env, { attempts, turnstile }))!;
    expect(res.status).toBe(403);
    expect(await attempts.failures('1.2.3.4', 0)).toHaveLength(0);
  });

  it('дутуу талбар → 400; secret алга → 500', async () => {
    const env = await makeEnv();
    const deps = { attempts: memoryAttemptStore(), turnstile };
    expect((await handleAuthRoute(loginReq({ username: 'a' }), env, deps))!.status).toBe(400);
    expect((await handleAuthRoute(loginReq(good), { ...env, AUTH_HASH: undefined }, deps))!.status).toBe(500);
  });

  it('10 минутад 5 буруу → 429 (зөв нууц үгтэй ч), цонх өнгөрвөл дахин болно, бусад IP хөндөгдөхгүй', async () => {
    const env = await makeEnv();
    const attempts = memoryAttemptStore();
    let t = 10_000;
    const deps = { attempts, turnstile, now: () => t };
    for (let i = 0; i < 5; i++, t += 60) {
      expect((await handleAuthRoute(loginReq(bad), env, deps))!.status).toBe(401);
    }
    const locked = (await handleAuthRoute(loginReq(good), env, deps))!;
    expect(locked.status).toBe(429);
    // 1-р буруу = 10000 → 10600 хүртэл хаалттай; одоо t = 10300
    expect(locked.headers.get('retry-after')).toBe('300');
    expect((await handleAuthRoute(loginReq(good, '5.6.7.8'), env, deps))!.status).toBe(200);
    t = 10_601;
    expect((await handleAuthRoute(loginReq(good), env, deps))!.status).toBe(200);
    expect(await attempts.failures('1.2.3.4', 0)).toHaveLength(0); // амжилттай бол цэвэрлэнэ
  });
});

describe('guardApi / me / logout', () => {
  it('cookie-гүй → 401, cookie-тэй → нэвтрүүлнэ, нийтийн зам → нэвтрүүлнэ', async () => {
    const env = await makeEnv();
    const now = 5000;
    expect((await guardApi(new Request(`${BASE}/api/rooms`), env, { now: () => now }))!.status).toBe(401);
    expect(await guardApi(new Request(`${BASE}/api/health`), env)).toBeNull();
    expect(await guardApi(new Request(`${BASE}/api/auth/me`), env)).toBeNull();
    const { token } = await createSessionToken(SECRET, now);
    const authed = new Request(`${BASE}/api/rooms`, { headers: { cookie: `x=1; camp_session=${token}` } });
    expect(await guardApi(authed, env, { now: () => now })).toBeNull();
  });

  it('өөр Origin-оос бичих хүсэлт → 403', async () => {
    const env = await makeEnv();
    const req = loginReq(good, '1.2.3.4', { origin: 'https://evil.example' });
    expect((await guardApi(req, env))!.status).toBe(403);
    expect(await guardApi(loginReq(good, '1.2.3.4', { origin: BASE }), env)).toBeNull();
  });

  it('me: нэвтрээгүй/нэвтэрсэн, logout cookie устгана', async () => {
    const env = await makeEnv();
    const me1 = await (await handleAuthRoute(new Request(`${BASE}/api/auth/me`), env))!.json();
    expect(me1).toEqual({ authenticated: false, turnstile_site_key: 'site-key' });
    const { token } = await createSessionToken(SECRET, Math.floor(Date.now() / 1000));
    const me2 = (await (await handleAuthRoute(
      new Request(`${BASE}/api/auth/me`, { headers: { cookie: `camp_session=${token}` } }),
      env,
    ))!.json()) as { authenticated: boolean };
    expect(me2.authenticated).toBe(true);
    const out = (await handleAuthRoute(new Request(`${BASE}/api/auth/logout`, { method: 'POST' }), env))!;
    expect(out.headers.get('set-cookie')).toMatch(/^camp_session=; Path=\/; Max-Age=0; HttpOnly/);
  });

  it('noindex толгой', () => {
    expect(withSecurityHeaders(new Response('x')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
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
    const out = (u: string) => handleAuthRoute(new Request(`${u}/api/auth/logout`, { method: 'POST' }), env);
    expect((await out('http://camp.example'))!.headers.get('set-cookie')).toMatch(/; Secure$/);
    expect((await out('http://localhost:8787'))!.headers.get('set-cookie')).not.toMatch(/Secure/);
  });
});
