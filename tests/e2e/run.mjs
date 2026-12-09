#!/usr/bin/env node
// E2E harness (A09-2): web build → clean local D1 (temp dir) → wrangler dev :8791 → vitest + Playwright (Chromium) → stop.
//
//   npm run test:e2e                     full run (build + fresh D1)
//   E2E_SKIP_BUILD=1 npm run test:e2e    reuse an existing dist/ (only if it was built WITHOUT EXPO_PUBLIC_API_MOCK)
//   E2E_KEEP=1                           keep the temp D1 dir for inspection (path is printed)
//   E2E_PORT=8795                        wrangler dev port (default 8791) — use a free one when another run is active
//
// Login: if worker/.dev.vars is missing the harness writes one (random user password, AUTH_HASH single-quoted per
// docs/LESSONS.md, Cloudflare always-pass Turnstile test secret) and remembers the password in worker/.dev.vars.e2e
// (gitignored, `.dev.vars*`). If worker/.dev.vars already exists it is never read: pass E2E_USER / E2E_PASSWORD
// (the credentials that file's AUTH_HASH was made for), unless worker/.dev.vars.e2e from an earlier harness run exists.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
process.chdir(root);
const PORT = Number(process.env.E2E_PORT || 8791);
const BASE = `http://127.0.0.1:${PORT}`;
const DEV_VARS = 'worker/.dev.vars';
const SIDE = 'worker/.dev.vars.e2e';
const t0 = Date.now();
const log = (m) => console.log(`[e2e ${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', ...opts });
  if (r.status !== 0) {
    console.error(`${cmd} ${args.join(' ')} failed (${r.status})\n${`${r.stdout}${r.stderr}`.split('\n').slice(-30).join('\n')}`);
    process.exit(1);
  }
  return r.stdout;
}

// 1. Web build (no mock; --clear because Metro caches inlined EXPO_PUBLIC_* — LESSONS)
if (process.env.E2E_SKIP_BUILD && existsSync('dist/index.html')) log('build skipped (E2E_SKIP_BUILD)');
else {
  log('expo export --platform web --clear …');
  const env = { ...process.env };
  delete env.EXPO_PUBLIC_API_MOCK;
  sh('npx', ['expo', 'export', '--platform', 'web', '--clear'], { env });
}

// 2. Credentials / worker/.dev.vars
let user = process.env.E2E_USER;
let password = process.env.E2E_PASSWORD;
if (!existsSync(DEV_VARS)) {
  user = 'e2e';
  password = `e2e-${randomBytes(12).toString('base64url')}`;
  const hash = sh('node', ['scripts/auth/hash-password.mjs', user], { input: password, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  writeFileSync(
    DEV_VARS,
    [
      '# local only — written by tests/e2e/run.mjs',
      `AUTH_HASH='${hash}'`,
      `SESSION_SECRET='${randomBytes(32).toString('base64url')}'`,
      "TURNSTILE_SECRET='1x0000000000000000000000000000000AA'",
      '',
    ].join('\n'),
  );
  writeFileSync(SIDE, `${JSON.stringify({ user, password })}\n`);
  log(`wrote ${DEV_VARS} (+ ${SIDE})`);
} else if (!password && existsSync(SIDE)) {
  ({ user, password } = JSON.parse(readFileSync(SIDE, 'utf8')));
}
if (!user || !password) {
  console.error(`${DEV_VARS} exists and was not made by this harness: set E2E_USER and E2E_PASSWORD for it.`);
  process.exit(1);
}

// 3. Clean local D1
const persist = mkdtempSync(join(tmpdir(), 'camp-e2e-d1-'));
log(`D1 migrations → ${persist}`);
sh('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '-c', 'worker/wrangler.toml', '--persist-to', persist], {
  env: { ...process.env, CI: '1' },
});

// 4. wrangler dev
log(`wrangler dev :${PORT}`);
const wr = spawn('npx', ['wrangler', 'dev', '-c', 'worker/wrangler.toml', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', persist], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
  env: { ...process.env, CI: '1' },
});
let wrOut = '';
wr.stdout.on('data', (d) => (wrOut += d));
wr.stderr.on('data', (d) => (wrOut += d));
const stop = () => {
  try {
    process.kill(-wr.pid, 'SIGTERM');
  } catch {}
};
process.on('SIGINT', () => {
  stop();
  process.exit(130);
});

let code = 1;
try {
  const deadline = Date.now() + 90_000;
  for (;;) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) break;
    } catch {}
    if (Date.now() > deadline || wr.exitCode !== null) throw new Error(`wrangler dev did not become healthy\n${wrOut.slice(-3000)}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  log('server up — vitest');
  const r = spawnSync('npx', ['vitest', 'run', '-c', 'tests/e2e/vitest.config.mts', ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, E2E_BASE: BASE, E2E_USER: user, E2E_PASSWORD: password, E2E_D1: persist },
  });
  code = r.status ?? 1;
} catch (e) {
  console.error(String(e));
} finally {
  stop();
  if (!process.env.E2E_KEEP) rmSync(persist, { recursive: true, force: true });
  else log(`kept D1 at ${persist}`);
  log(code === 0 ? 'PASS' : `FAIL (${code})`);
}
process.exit(code);
