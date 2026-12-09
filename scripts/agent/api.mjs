#!/usr/bin/env node
// Local API шалгалт (wrangler dev): node scripts/agent/api.mjs <METHOD> <path> [json-body | @file.json]
// Нэвтрэлт: DEV_USER/DEV_PASS (worker/.dev.vars-ийн local хэрэглэгч), Turnstile тест secret үргэлж давна.
// Cookie-г .wrangler/api-cookie-д хадгална. BASE анхдагч http://127.0.0.1:8787. Гаралт: статус + JSON (MAX_OUT тэмдэгт).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const JAR = 'worker/.wrangler/api-cookie';
const ORIGIN = new URL(BASE).origin;
const [method = 'GET', path = '/api/health', raw] = process.argv.slice(2);

async function login() {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    // CSRF шалгалт: бичих хүсэлтэд Origin (= BASE) шаардлагатай (worker/src/auth guardApi)
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ username: process.env.DEV_USER || 'dev', password: process.env.DEV_PASS || 'devpass-local-1', turnstile_token: 'x' }),
  });
  if (!r.ok) throw new Error(`login ${r.status} ${await r.text()}`);
  const c = r.headers.get('set-cookie').split(';')[0];
  mkdirSync('worker/.wrangler', { recursive: true });
  writeFileSync(JAR, c);
  return c;
}

const body = raw ? (raw.startsWith('@') ? readFileSync(raw.slice(1), 'utf8') : raw) : undefined;
const call = (cookie) =>
  fetch(`${BASE}${path}`, { method, headers: { cookie, origin: ORIGIN, ...(body ? { 'content-type': 'application/json' } : {}) }, body });

let cookie = existsSync(JAR) ? readFileSync(JAR, 'utf8') : await login();
let res = await call(cookie);
if (res.status === 401) res = await call(await login());
const text = await res.text();
const max = Number(process.env.MAX_OUT || 4000);
console.log(res.status, text.length > max ? `${text.slice(0, max)}… (${text.length} тэмдэгт)` : text);
if (res.status >= 500) process.exit(1);
