import { execFileSync } from 'node:child_process';
import type { ChangeLogDto, HistoryResponse } from '../../src/domain/types/api';
import { dailySummary, nightOccupancy, occupancyLevel, type CodeFlags, type Occupant, type PairedSchedule } from '../../src/domain/rules';

// Adapters the reconcile tests run through: the A03-2 rules module (in-process) and the A02-3 import API (HTTP, gated).

/**
 * A02-3 (worker/src/api/imports.ts) against a running `wrangler dev` with a FRESH local D1 (migrations 0001–0004).
 * The worker cannot run inside vitest here (no Miniflare / vitest-pool-workers harness in the repo; L1's worker tests are
 * pure functions), so the import tests talk HTTP to a server started by hand and are gated on `A09_API`:
 *
 *   npx wrangler d1 migrations apply camp-room-app --local -c worker/wrangler.toml --persist-to <scratch>/d1
 *   npx wrangler dev -c worker/wrangler.toml --port 8787 --persist-to <scratch>/d1     (needs worker/.dev.vars + an existing dist/)
 *   A09_API=http://127.0.0.1:8787 A09_D1=<scratch>/d1 npx vitest run tests --reporter=dot   (A09_D1 optional: op_id check)
 *
 * Login = scripts/agent/api.mjs conventions (DEV_USER/DEV_PASS, default dev / devpass-local-1; Turnstile test secret).
 * Without A09_API the tests are skipped, so `npm run verify` stays offline. The suite writes: use a fresh D1 each run.
 */
export interface ImportPipeline {
  readonly base: string;
  /** JSON call with the session cookie (logs in on first use / 401). Throws on non-2xx unless `allow` lists the status. */
  call<T>(method: string, path: string, body?: unknown, allow?: number[]): Promise<{ status: number; body: T }>;
  /** Every change_log row (GET /api/history, all pages), optionally filtered by import_id. */
  history(query?: Record<string, string | number>): Promise<ChangeLogDto[]>;
  /** Direct read-only SQL on the same local D1 (`wrangler d1 execute --local --persist-to $A09_D1`) for columns the API does
   *  not expose (change_log.op_id). Undefined when A09_D1 is not set. */
  sql?(query: string): Array<Record<string, unknown>>;
}

const API = process.env.A09_API?.replace(/\/$/, '');
const PERSIST = process.env.A09_D1;

function localSql(query: string): Array<Record<string, unknown>> {
  const out = execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', 'camp-room-app', '--local', '-c', 'worker/wrangler.toml', '--persist-to', PERSIST!, '--json', '--command', query],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  return (JSON.parse(out) as Array<{ results: Array<Record<string, unknown>> }>)[0].results;
}

function httpPipeline(base: string): ImportPipeline {
  let cookie: string | null = null;
  const origin = new URL(base).origin;
  const login = async () => {
    const r = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      // CSRF шалгалт: бичих хүсэлтэд Origin (= base) шаардлагатай
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ username: process.env.DEV_USER || 'dev', password: process.env.DEV_PASS || 'devpass-local-1', turnstile_token: 'x' }),
    });
    if (!r.ok) throw new Error(`login ${r.status} ${await r.text()}`);
    cookie = r.headers.get('set-cookie')!.split(';')[0];
  };
  const self: ImportPipeline = {
    base,
    ...(PERSIST ? { sql: localSql } : {}),
    async call<T>(method: string, path: string, body?: unknown, allow: number[] = []) {
      if (!cookie) await login();
      const send = () =>
        fetch(`${base}${path}`, {
          method,
          headers: { cookie: cookie!, origin, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      let r = await send();
      if (r.status === 401) {
        await login();
        r = await send();
      }
      const text = await r.text();
      if (!r.ok && !allow.includes(r.status)) throw new Error(`${method} ${path} → ${r.status} ${text.slice(0, 2000)}`);
      return { status: r.status, body: (text ? JSON.parse(text) : null) as T };
    },
    async history(query = {}) {
      const out: ChangeLogDto[] = [];
      let cursor: string | null = null;
      do {
        const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)])), limit: '500' });
        if (cursor) qs.set('cursor', cursor);
        const { body } = await self.call<HistoryResponse>('GET', `/api/history?${qs}`);
        out.push(...body.items);
        cursor = body.next_cursor;
      } while (cursor);
      return out;
    },
  };
  return self;
}

/** Set when A09_API points at a running `wrangler dev` (see above); null → the A02-3 tests are skipped. */
export const importPipeline: ImportPipeline | null = API ? httpPipeline(API) : null;

/** Per-day totals from the A03-2 rules module (src/domain/rules). */
export interface DailyRuleTotals {
  breakfast: number;
  lunch: number;
  dinner: number;
  bed_night: number;
  /** occupied beds / people sleeping in camp that night (PRD §6.2) */
  occupancy?: number;
}

/** A03-2 adapter: meals / bed-nights / occupancy per day from stays + stay_codes flags. */
export interface RulesAdapter {
  dailyTotals(
    stays: ReadonlyArray<{ date: string; code: string; room_no?: string | null }>,
    stayCodes: readonly CodeFlags[],
  ): Record<string, DailyRuleTotals>;
  /** One room, one night (PRD §6.2): people counted against the room size + the colour level. */
  roomNight(
    room: { room_size: number; under_repair: 0 | 1 },
    occupants: readonly Occupant[],
    schedules: readonly PairedSchedule[],
    date: string,
  ): { occupied: number; level: string };
}

/** A03-2 (merged): src/domain/rules dailySummary over the stays' own date span; occupancy = nightOccupancy + occupancyLevel. */
export const rulesAdapter: RulesAdapter = {
  dailyTotals(stays, stayCodes) {
    if (stays.length === 0) return {};
    const dates = stays.map((s) => s.date).sort();
    const sum = dailySummary(stays.map((s) => ({ date: s.date, code: s.code, shift_code: null })), stayCodes, dates[0], dates[dates.length - 1]);
    return Object.fromEntries(
      sum.days.map((d) => [d.date, { breakfast: d.breakfast, lunch: d.lunch, dinner: d.dinner, bed_night: d.bed_nights }]),
    );
  },
  roomNight(room, occupants, schedules, date) {
    const occupied = nightOccupancy(occupants, schedules, date);
    return { occupied, level: occupancyLevel(room, occupied) };
  },
};
