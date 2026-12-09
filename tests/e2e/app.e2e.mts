// A09-2 E2E: real web build (dist/) + wrangler dev + clean local D1, driven with Playwright (Chromium) under vitest.
// Run via `npm run test:e2e` (tests/e2e/run.mjs) — needs E2E_BASE / E2E_USER / E2E_PASSWORD from the harness.
// Tests run in order and build on each other (login → import → board → report → movements → 409 → offline).
// The browser clock is pinned to 2026-11-10 (UB) so the default date/month of every screen is inside the imported November.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';

import { parseAttendanceFile } from '../../src/domain/import';
import { readShiftChangeFile } from '../../src/domain/shiftchange';
import { seedStayCodes } from '../fixtures/seed';

// Playwright is preinstalled globally (NODE_PATH), not in package.json → CJS require resolves it.
const { chromium } = createRequire(import.meta.url)('playwright');

const BASE = process.env.E2E_BASE;
const USER = process.env.E2E_USER ?? '';
const PASSWORD = process.env.E2E_PASSWORD ?? '';
const NOW = new Date('2026-11-10T04:00:00Z'); // 12:00 UB
const MONTH = '2026-11';
const PHONE = { w: 390, h: 844 };
const DESKTOP = { w: 1280, h: 800 };
const LEVEL_FG = new Set(['#4B5563', '#166534', '#B91C1C', '#6B21A8', '#374151'].map(hexToRgb)); // src/components/occupancy.ts

function hexToRgb(h: string) {
  const n = parseInt(h.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

// Cloudflare Turnstile is loaded from challenges.cloudflare.com; the sandbox browser has no route there, so the widget
// script is replaced by a stub that immediately hands out a token. The worker still verifies it server-side with the
// always-pass test secret (TURNSTILE_SECRET in worker/.dev.vars).
const TURNSTILE_STUB = `window.turnstile = {
  render(el, o) { setTimeout(() => o.callback('XXXX.DUMMY.TOKEN.XXXX'), 50); return 'w' + Math.random(); },
  reset() {}, remove() {},
};`;

type Ctx = Awaited<ReturnType<typeof newContext>>;
let browser: any;
let storageState: any; // session cookie after the UI login (scenario 1)

async function newContext(opts: { viewport?: { w: number; h: number }; device?: string; loggedIn?: boolean } = {}) {
  const vp = opts.viewport ?? PHONE;
  const context = await browser.newContext({
    viewport: { width: vp.w, height: vp.h },
    acceptDownloads: true,
    locale: 'mn-MN',
    timezoneId: 'Asia/Ulaanbaatar',
    ...(opts.loggedIn !== false && storageState ? { storageState } : {}),
  });
  await context.route('https://challenges.cloudflare.com/**', (route: any) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: TURNSTILE_STUB }),
  );
  if (opts.device) await context.addInitScript((d: string) => localStorage.setItem('camp.device', d), opts.device);
  const page = await context.newPage();
  await page.clock.setFixedTime(NOW);
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(String(e)));
  return { context, page, errors };
}

/**
 * JSON API call with the page's session cookie (page.request shares the context's cookie jar).
 * page.request is not a browser fetch: send the page's Origin like a real same-origin fetch would (CSRF guard, S5).
 */
async function apiCall<T = any>(page: any, method: string, path: string, body?: unknown): Promise<T> {
  const origin = new URL(BASE).origin;
  const res = await page.request.fetch(`${BASE}${path}`, {
    method,
    ...(body === undefined ? { headers: { origin } } : { data: body, headers: { origin, 'content-type': 'application/json' } }),
  });
  const text = await res.text();
  if (!res.ok()) throw new Error(`${method} ${path} → ${res.status()} ${text.slice(0, 1000)}`);
  return JSON.parse(text) as T;
}

async function waitBoard(page: any) {
  await page.getByText('Өрөөний самбар').first().waitFor({ timeout: 30_000 });
}

const root = resolve(import.meta.dirname, '../..');
const attendance = parseAttendanceFile(readFileSync(resolve(root, 'docs/Өрөө бүртгэл.xlsx')), {
  stayCodes: seedStayCodes().map((s) => s.code),
});
const shiftChange = readShiftChangeFile(readFileSync(resolve(root, 'docs/ShiftChange.xlsx')));
const cells = (rows: ReadonlyArray<{ days: Record<string, string> }>) => rows.reduce((a, r) => a + Object.keys(r.days).length, 0);

// Shared between scenarios (chosen from the imported data)
let leaverId = 0; // present on 11/15 with an automatic «R» → departs D1
let arriverId = 0; // not in camp on 11/15 → arrives R1
let editId = 0; // two-device edit target

describe.skipIf(!BASE)('A09-2 E2E (wrangler dev + local D1 + Chromium)', () => {
  beforeAll(async () => {
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser?.close();
  });

  it('1. login: wrong password → Mongolian error; correct → board (390×844)', async () => {
    const { context, page, errors } = await newContext({ loggedIn: false });
    await page.goto(BASE);
    const user = page.locator('input[autocomplete="username"]');
    const pass = page.locator('input[type="password"]');
    await user.waitFor({ timeout: 30_000 });
    await expect.poll(() => page.getByText('Кемпийн бүртгэл').count()).toBe(1);
    await user.fill(USER);
    await pass.fill(`${PASSWORD}-wrong`);
    const submit = page.getByRole('button', { name: 'Нэвтрэх' });
    await expect.poll(() => submit.isEnabled(), { timeout: 10_000 }).toBe(true); // Turnstile token arrived
    await submit.click();
    await page.getByText('Нэр эсвэл нууц үг буруу.').waitFor({ timeout: 15_000 });
    await pass.fill(PASSWORD);
    await expect.poll(() => submit.isEnabled(), { timeout: 10_000 }).toBe(true); // widget re-rendered → new token
    await submit.click();
    await waitBoard(page);
    expect(await page.getByText('Нэр эсвэл нууц үг буруу.').count()).toBe(0);
    storageState = await context.storageState();
    expect(storageState.cookies.length).toBeGreaterThan(0);
    expect(errors).toEqual([]);
    await context.close();
  });

  it('2. import through the UI (/import, A05-4): attendance dry-run 619 / 6850 → commit; ShiftChange 293 → commit', async () => {
    const { context, page } = await newContext({ device: 'e2e' });
    await page.goto(BASE);
    await waitBoard(page);
    // Board is empty before the import
    await page.getByText('Өрөө алга').or(page.getByText(/^0\/\d+ ор дүүрсэн$/)).first().waitFor({ timeout: 30_000 });
    expect(attendance.rows).toHaveLength(619);
    expect(cells(attendance.rows)).toBe(6850);
    expect(shiftChange.rows).toHaveLength(293);

    /** Pick a file in the browser, wait for the app's own dry-run, then «Импортыг хадгалах» → confirm «Хадгалах». */
    const importFile = async (file: string, pickTitle: string) => {
      const dryRes = page.waitForResponse((r: any) => r.url().endsWith('/api/import/dry-run'), { timeout: 60_000 });
      const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 15_000 }), page.getByRole('button', { name: pickTitle }).click()]);
      // Buffer payload: setFiles(<path>) left input.files empty in this sandbox (headless Chromium), so send the bytes.
      await chooser.setFiles({ name: file, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: readFileSync(resolve(root, 'docs', file)) });
      const dry = await dryRes;
      expect(dry.status()).toBe(200);
      const save = page.getByRole('button', { name: 'Импортыг хадгалах' });
      await page.getByText('Хадгалахад бэлэн.').waitFor({ timeout: 30_000 });
      await save.click();
      const commitRes = page.waitForResponse((r: any) => r.url().endsWith('/api/import/commit'), { timeout: 60_000 });
      await page.getByRole('button', { name: 'Хадгалах', exact: true }).click(); // confirm dialog
      const commit = await commitRes;
      expect(commit.status()).toBe(200);
      await page.getByText('Импорт хадгалагдлаа ✓').waitFor({ timeout: 30_000 });
      return { req: JSON.parse(dry.request().postData()), dry: await dry.json(), commit: await commit.json() };
    };

    await page.goto(`${BASE}/import`);
    await page.getByRole('button', { name: 'Excel файл сонгох' }).waitFor({ timeout: 30_000 });
    const att = await importFile('Өрөө бүртгэл.xlsx', 'Excel файл сонгох');
    expect(att.req).toMatchObject({ file_kind: 'attendance', month: MONTH });
    expect(att.req.attendance_rows).toHaveLength(619);
    expect(cells(att.req.attendance_rows)).toBe(6850); // browser parser == node parser
    expect(att.dry.summary).toEqual({ rows: 619, added: 619, changed: 0, unchanged: 0, conflicts: 0 });
    expect(att.commit).toMatchObject({ ok: true, added: 619, changed: 0, skipped: 0 });
    await page.getByText(/шинэ 619 · өөрчлөгдсөн 0 · алгассан 0/).waitFor();
    const report = await apiCall(page, 'GET', `/api/reports/attendance?month=${MONTH}`);
    expect(report.rows).toHaveLength(577); // 619 − 42 rows without any day code (PLAN A09-1)
    expect(cells(report.rows)).toBe(6850);

    await page.getByRole('button', { name: 'Өөр файл импортлох' }).click();
    const sc = await importFile('ShiftChange.xlsx', 'Excel файл сонгох');
    expect(sc.req.file_kind).toBe('shiftchange');
    expect(sc.req.shiftchange_rows).toHaveLength(293);
    expect(sc.dry.summary).toMatchObject({ rows: 293, conflicts: 0 });
    expect(sc.commit).toMatchObject({ ok: true, changed: 293, skipped: 0 });
    expect(cells((await apiCall(page, 'GET', `/api/reports/attendance?month=${MONTH}`)).rows)).toBe(6850);
    const imports = await apiCall(page, 'GET', '/api/imports');
    expect(imports.imports).toHaveLength(2);
    await context.close();
  });

  for (const vp of [PHONE, DESKTOP]) {
    it(`3. board ${vp.w}×${vp.h}: colored room tiles, totals, date bar change, open a room`, async () => {
      const { context, page, errors } = await newContext({ viewport: vp });
      await page.goto(BASE);
      await waitBoard(page);
      const dateInput = page.getByLabel('Огноо (ЖЖЖЖ-СС-ӨӨ)').first();
      await expect.poll(() => dateInput.inputValue()).toBe('2026-11-10');
      const tiles = page.getByRole('button', { name: /^Өрөө \d+, \d+\/\d+ ор, / });
      await tiles.first().waitFor({ timeout: 30_000 });
      expect(await tiles.count()).toBeGreaterThan(10);

      // Colors: each tile's left border uses a level color; several levels on the screen
      const colors: string[] = await tiles.evaluateAll((els: HTMLElement[]) => els.map((e) => getComputedStyle(e).borderLeftColor));
      expect(colors.every((c) => LEVEL_FG.has(c))).toBe(true);
      expect(new Set(colors).size).toBeGreaterThan(1);

      // Totals: non-empty numbers, people > 0
      const totals = page.getByLabel('Өдрийн нийт');
      const readTotals = async () => (await totals.innerText()).replace(/\s+/g, ' ');
      const t10 = await readTotals();
      const people10 = Number(/(\d+)\/\d+ Хүн \/ ор/.exec(t10)?.[1] ?? /(\d+)\/\d+/.exec(t10)?.[1]);
      expect(people10).toBeGreaterThan(0);
      expect(await page.getByText(/^\d+\/\d+ ор дүүрсэн$/).innerText()).toMatch(new RegExp(`^${people10}/`));

      // Date bar: next day arrow, then typed date (11/18 → 11/19 is a shift-change night; numbers change)
      await page.getByRole('button', { name: 'Дараах өдөр' }).first().click();
      await expect.poll(() => dateInput.inputValue()).toBe('2026-11-11');
      await dateInput.fill('2026-11-19');
      await dateInput.press('Enter');
      await expect.poll(() => dateInput.inputValue()).toBe('2026-11-19');
      await expect.poll(readTotals, { timeout: 15_000 }).not.toBe(t10);
      expect(await readTotals()).toMatch(/\d/);

      // Open a room with people
      const busy = page.getByRole('button', { name: /^Өрөө \d+, [1-9]\d*\/\d+ ор, / }).first();
      const label = (await busy.getAttribute('aria-label'))!;
      const [, roomNo, occ] = /^Өрөө (\d+), (\d+\/\d+) ор/.exec(label)!;
      await busy.click();
      await page.getByText(`Өрөө ${roomNo} · ${occ} ор`).waitFor({ timeout: 10_000 });
      await page.getByRole('button', { name: 'Өрөөний тохиргоо засах' }).waitFor();
      await page.getByRole('button', { name: 'Хаах' }).last().click();
      await expect.poll(() => page.getByText(`Өрөө ${roomNo} · ${occ} ор`).count()).toBe(0);
      expect(errors).toEqual([]);
      await context.close();
    });
  }

  it('4. reports: monthly Excel download → 3 sheets, attendance sheet 577 employee rows (6850 day codes)', async () => {
    const { context, page } = await newContext();
    await page.goto(`${BASE}/reports`);
    await page.getByText('Тайлан').first().waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: /Excel/ }).first().click(); // «Excel» tab chip
    const btn = page.getByRole('button', { name: 'Сарын Excel татах' });
    await btn.waitFor({ timeout: 15_000 });
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), btn.click()]);
    // Headless Chromium reports blob downloads with a non-ASCII `download` name as «download» (checked with a bare
    // page too), so the file name is taken from the app's own toast instead.
    await page.getByText('Татлаа: Өрөө бүртгэл 2026-11.xlsx').waitFor({ timeout: 10_000 });
    const wb = XLSX.read(readFileSync(await download.path()), { type: 'buffer' });
    expect(wb.SheetNames).toHaveLength(3);
    const ws = wb.Sheets[wb.SheetNames[0]];
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null });
    expect(aoa[0].slice(0, 6)).toEqual(['Өрөө', 'Shift', 'ID', 'Овог', 'Нэр', 'Албан тушаал']);
    const empRows = aoa.slice(1).filter((r) => r[3] != null || r[4] != null);
    expect(empRows).toHaveLength(577);
    const totalCol = (aoa[0] as unknown[]).indexOf('Total');
    expect(empRows.reduce((a, r) => a + Number(r[totalCol] ?? 0), 0)).toBe(6850);
    await context.close();
  });

  it('5. movements: D1 departure + R1 arrival on 11/15 through /movements, persisted (API GET + reload)', async () => {
    const { context, page } = await newContext({ device: 'e2e-phone' });
    await page.goto(BASE);
    await waitBoard(page);
    const DATE = '2026-11-15';
    const stayOn = async (id: number) =>
      (await apiCall(page, 'GET', `/api/employees/${id}/stays?month=${MONTH}`)).stays.find((s: any) => s.date === DATE) ?? null;

    // Pick a leaver (automatic «R» on 11/15 with an R the next day) and an arriver (no stay on 11/15)
    const rooms = await apiCall(page, 'GET', `/api/rooms?date=${DATE}`);
    const present = rooms.rooms.flatMap((r: any) => r.occupants).filter((o: any) => o.code === 'R');
    for (const o of present) {
      const s = await apiCall(page, 'GET', `/api/employees/${o.employee_id}/stays?month=${MONTH}`);
      const by = Object.fromEntries(s.stays.map((x: any) => [x.date, x]));
      if (by[DATE]?.source !== 'гараар' && by['2026-11-16']?.code === 'R') {
        leaverId = o.employee_id;
        break;
      }
    }
    const list = await apiCall(page, 'GET', `/api/employees?limit=200&active=true`);
    for (const e of list.items) {
      if (e.id === leaverId || !e.shift_code) continue;
      if (!(await stayOn(e.id))) {
        arriverId = e.id;
        break;
      }
    }
    expect(leaverId).toBeGreaterThan(0);
    expect(arriverId).toBeGreaterThan(0);

    // Departure D1 (dir=out, default meal = morning → D1), confirm dialog
    await page.goto(`${BASE}/movements?ids=${leaverId}&dir=out&date=${DATE}`);
    const goOut = page.getByRole('button', { name: '1 ажилтныг явсан (D1) болгох' });
    await goOut.waitFor({ timeout: 30_000 });
    await goOut.click();
    await page.getByRole('button', { name: 'Явсан болгох' }).click();
    await page.getByText('1 ажилтан явсан (D1) бүртгэгдлээ').waitFor({ timeout: 15_000 });
    await page.getByText(/^✓ Бүртгэгдлээ/).waitFor();

    // Arrival R1 (dir=in, default meal = evening → R1), room left empty (server suggests / unassigned)
    await page.goto(`${BASE}/movements?ids=${arriverId}&dir=in&date=${DATE}`);
    const goIn = page.getByRole('button', { name: '1 ажилтныг ирсэн (R1) болгох' });
    await goIn.waitFor({ timeout: 30_000 });
    await goIn.click();
    const over = page.getByRole('button', { name: 'Тийм, оруулах' });
    const done = page.getByText('1 ажилтан ирсэн (R1) бүртгэгдлээ');
    await done.or(over).first().waitFor({ timeout: 15_000 });
    if (await over.count()) await over.click();
    await done.waitFor({ timeout: 15_000 });

    // Persisted: API GET, and the employee screen after a reload shows the code count
    expect(await stayOn(leaverId)).toMatchObject({ code: 'D1', source: 'гараар' });
    expect((await apiCall(page, 'GET', `/api/employees/${leaverId}/stays?month=${MONTH}`)).stays.some((s: any) => s.date > DATE)).toBe(false);
    expect(await stayOn(arriverId)).toMatchObject({ code: 'R1' });
    await page.goto(`${BASE}/employee/${leaverId}`);
    await page.reload();
    await page.getByText(/Кодоор: .*D1 1/).waitFor({ timeout: 30_000 });
    await context.close();
  });

  it('6. two devices edit the same employee → second save gets 409, conflict dialog (Mongolian), server keeps A', async () => {
    const a = await newContext({ device: 'e2e-A' });
    const b = await newContext({ device: 'e2e-B' });
    editId = arriverId || 1;
    const before = (await apiCall(a.page, 'GET', `/api/employees/${editId}`)).employee;
    const openEdit = async ({ page }: Ctx, phone: string) => {
      await page.goto(`${BASE}/employee/${editId}`);
      await page.getByRole('button', { name: 'Засах' }).waitFor({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Засах' }).click();
      const field = page.getByLabel('Утас');
      await field.waitFor();
      await field.fill(phone);
    };
    // Both load the same version, then A saves, then B saves its stale copy
    await openEdit(a, '99110001');
    await openEdit(b, '88220002');
    await a.page.getByRole('button', { name: 'Хадгалах' }).click();
    await a.page.getByText('Хадгаллаа').waitFor({ timeout: 15_000 });
    const conflictRes = b.page.waitForResponse(
      (r: any) => r.request().method() === 'PATCH' && r.url().endsWith(`/api/employees/${editId}`),
      { timeout: 15_000 },
    );
    await b.page.getByRole('button', { name: 'Хадгалах' }).click();
    const res409 = await conflictRes;
    expect(res409.status()).toBe(409);
    expect((await res409.json()).error?.code).toBe('conflict');
    const title = b.page.getByText('Өөр төхөөрөмж саяхан өөрчилсөн', { exact: true });
    await title.waitFor({ timeout: 15_000 });
    const dialog = await b.page.getByRole('alert').filter({ has: title }).innerText();
    expect(dialog).toContain('phone: одоо «99110001» (e2e-A), таных «88220002»');
    expect(dialog).toContain('Миний утгаар дарах');
    await b.page.getByRole('button', { name: 'Болих' }).last().click();
    await expect.poll(() => title.count()).toBe(0);

    const after = (await apiCall(a.page, 'GET', `/api/employees/${editId}`)).employee;
    expect(after.phone).toBe('99110001');
    expect(after.updated_at > before.updated_at).toBe(true);
    const hist = await apiCall(a.page, 'GET', `/api/history?employee_id=${editId}&limit=50`);
    expect(hist.items.some((x: any) => x.device === 'e2e-A' && x.field === 'phone')).toBe(true);
    expect(hist.items.some((x: any) => x.device === 'e2e-B')).toBe(false);
    await a.context.close();
    await b.context.close();
  });

  // --- Offline (A08-2 wired by L2: initOffline in src/app/_layout.tsx, cachedCall in src/api/use-api.ts, apiWrite/submitWrite
  // in src/api/write.ts, SyncBar/SyncSheet in src/components/sync, StaleNotice in src/components/feedback/state-view.tsx) ---

  /** Offline-capable page: SW controls it (so a reload works offline) and the static bundle went through the SW once. */
  async function swReady(page: any, path: string) {
    await page.goto(`${BASE}${path}`);
    await page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 30_000 });
    await page.reload(); // bundle/assets now fetched through the SW → cache-first copies for the offline reload
  }
  const syncBar = (page: any) => page.getByTestId('sync-bar');
  const editPhone = async (page: any, phone: string) => {
    await page.getByRole('button', { name: 'Засах' }).click();
    const field = page.getByLabel('Утас');
    await field.waitFor();
    await field.fill(phone);
    await page.getByRole('button', { name: 'Хадгалах' }).click();
  };

  it('7. offline read: board + employee loaded online, then offline reload → cached data with «Сүлжээгүй — HH:mm-ийн дата»', async () => {
    const { context, page } = await newContext({ device: 'e2e-read' });
    const id = editId || 1;
    await swReady(page, `/employee/${id}`);
    const emp = (await apiCall(page, 'GET', `/api/employees/${id}`)).employee;
    await page.getByText(`Утас`).first().waitFor({ timeout: 30_000 });
    await page.getByText(emp.phone).waitFor({ timeout: 30_000 });
    await page.goto(BASE);
    await waitBoard(page);
    const tiles = page.getByRole('button', { name: /^Өрөө \d+, \d+\/\d+ ор, / });
    await tiles.first().waitFor({ timeout: 30_000 });
    const onlineTiles = await tiles.count();
    const onlineSubtitle = await page.getByText(/^\d+\/\d+ ор дүүрсэн$/).innerText();

    await context.setOffline(true);
    await page.reload();
    await waitBoard(page);
    await syncBar(page).filter({ hasText: 'Сүлжээгүй' }).waitFor({ timeout: 15_000 });
    const notice = page.getByTestId('stale-notice').first();
    await notice.waitFor({ timeout: 15_000 });
    expect(await notice.innerText()).toMatch(/^Сүлжээгүй — \d{2}:\d{2}-ийн дата/);
    await tiles.first().waitFor({ timeout: 15_000 });
    expect(await tiles.count()).toBe(onlineTiles);
    expect(await page.getByText(/^\d+\/\d+ ор дүүрсэн$/).innerText()).toBe(onlineSubtitle);

    await page.goto(`${BASE}/employee/${id}`); // offline navigation: SW shell + IndexedDB data
    await page.getByText(emp.phone).waitFor({ timeout: 15_000 });
    expect(await page.getByTestId('stale-notice').first().innerText()).toMatch(/^Сүлжээгүй — \d{2}:\d{2}-ийн дата/);

    await context.setOffline(false);
    await expect.poll(() => page.getByTestId('stale-notice').count(), { timeout: 15_000 }).toBe(0); // auto-refresh online
    await expect.poll(() => syncBar(page).count(), { timeout: 15_000 }).toBe(0);
    await context.close();
  });

  it('8. offline edit → «Дараалалд хадгаллаа», «1 засвар хүлээгдэж байна» → online → synced, pending 0, server has value', async () => {
    const { context, page } = await newContext({ device: 'e2e-offline' });
    const id = editId || 1;
    await swReady(page, `/employee/${id}`);
    await page.getByRole('button', { name: 'Засах' }).waitFor({ timeout: 30_000 });
    await context.setOffline(true);
    await syncBar(page).filter({ hasText: 'Сүлжээгүй' }).waitFor({ timeout: 15_000 });
    await editPhone(page, '77330003');
    await page.getByText('Дараалалд хадгаллаа').waitFor({ timeout: 15_000 });
    await syncBar(page).filter({ hasText: '1 засвар хүлээгдэж байна' }).waitFor({ timeout: 15_000 });
    expect((await apiCall(page, 'GET', `/api/employees/${id}`)).employee.phone).not.toBe('77330003'); // not sent yet

    const synced = page.waitForResponse((r: any) => r.url().endsWith('/api/sync') && r.request().method() === 'POST', { timeout: 30_000 });
    await context.setOffline(false);
    expect((await synced).status()).toBe(200);
    await expect.poll(() => syncBar(page).count(), { timeout: 30_000 }).toBe(0); // pending 0, no conflicts → bar hidden
    expect((await apiCall(page, 'GET', `/api/employees/${id}`)).employee.phone).toBe('77330003');
    const hist = await apiCall(page, 'GET', `/api/history?employee_id=${id}&limit=50`);
    expect(hist.items.some((x: any) => x.device === 'e2e-offline' && x.field === 'phone' && x.new_value === '77330003')).toBe(true);
    await context.close();
  });

  it('9. offline conflict: A edits offline, B edits online, A reconnects → conflict in A\'s sync sheet → «Серверийнхийг үлдээх» keeps B', async () => {
    const a = await newContext({ device: 'e2e-A-off' });
    const b = await newContext({ device: 'e2e-B-on' });
    const id = editId || 1;
    await swReady(a.page, `/employee/${id}`);
    await a.page.getByRole('button', { name: 'Засах' }).waitFor({ timeout: 30_000 });
    await a.context.setOffline(true);
    await editPhone(a.page, '66440004');
    await a.page.getByText('Дараалалд хадгаллаа').waitFor({ timeout: 15_000 });
    await syncBar(a.page).filter({ hasText: '1 засвар хүлээгдэж байна' }).waitFor({ timeout: 15_000 });

    await b.page.goto(`${BASE}/employee/${id}`);
    await b.page.getByRole('button', { name: 'Засах' }).waitFor({ timeout: 30_000 });
    await editPhone(b.page, '55550005');
    await b.page.getByText('Хадгаллаа').waitFor({ timeout: 15_000 });

    await a.context.setOffline(false);
    const bar = syncBar(a.page).filter({ hasText: '1 зөрчил — харах' });
    await bar.waitFor({ timeout: 30_000 });
    expect(await bar.innerText()).not.toMatch(/засвар хүлээгдэж/);
    await bar.click();
    await a.page.getByText('Зөрчил (1)').waitFor({ timeout: 10_000 });
    await a.page.getByText(`Ажилтны мэдээлэл · ажилтан #${id}`).waitFor();
    await a.page.getByText(/^Сервер: «55550005» \(e2e-B-on/).waitFor();
    await a.page.getByText('Таных: «66440004»').waitFor();
    await a.page.getByRole('button', { name: 'Серверийнхийг үлдээх' }).click();
    await a.page.getByText('Серверийн утга үлдлээ').waitFor({ timeout: 10_000 });
    await a.page.getByText('Зөрчил алга').waitFor({ timeout: 10_000 });

    const emp = (await apiCall(a.page, 'GET', `/api/employees/${id}`)).employee;
    expect(emp.phone).toBe('55550005');
    const hist = await apiCall(a.page, 'GET', `/api/history?employee_id=${id}&limit=50`);
    expect(hist.items.some((x: any) => x.device === 'e2e-A-off')).toBe(false);
    await a.page.getByRole('button', { name: 'Хаах' }).last().click();
    await expect.poll(() => syncBar(a.page).count(), { timeout: 15_000 }).toBe(0);
    await a.page.getByText('55550005').first().waitFor({ timeout: 15_000 }); // employee screen re-fetched
    await a.context.close();
    await b.context.close();
  });
});
