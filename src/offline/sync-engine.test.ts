import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ConflictBody, SetStaysRequest, SyncOpResult, SyncRequest, SyncResponse } from '@/domain/types/api';

import { OfflineQueueError } from './ops';
import { ReadCache } from './read-cache';
import { MemoryStorage } from './storage';
import { SyncEngine, type EnqueueInput } from './sync-engine';
import { OfflineHttpError } from './transport';

/** Жижиг хуурамч сервер: stays (employee,date) → {code, updated_at, device}; /api/sync семантик (≤10, 409, ok). */
class FakeServer {
  rows = new Map<string, { code: string; updated_at: string; device: string }>();
  requests: SyncRequest[] = [];
  applied: string[] = [];
  clock = 0;
  limit = 10;
  /** 'network' = хүсэлт хүрэхгүй; 'drop' = бичээд хариу гээгдэнэ; 401 */
  mode: 'ok' | 'network' | 'drop' | '401' | '500' = 'ok';
  /** Эдгээр op_id нэг удаа per-op 'internal' алдаа буцаана (бичихгүй) */
  failOnce = new Set<string>();

  tick() {
    return new Date(Date.UTC(2026, 11, 9, 0, 0, ++this.clock)).toISOString();
  }

  transport = async (req: SyncRequest): Promise<SyncResponse> => {
    if (this.mode === 'network') throw new OfflineHttpError(0, 'network', 'offline');
    if (this.mode === '401') throw new OfflineHttpError(401, 'unauthorized', 'no');
    if (this.mode === '500') throw new OfflineHttpError(500, 'internal', 'boom');
    this.requests.push(JSON.parse(JSON.stringify(req)));
    const results: SyncOpResult[] = req.ops.map((op, i) => {
      if (i >= this.limit) return { op_id: op.op_id, status: 'error', error: { code: 'rate_limited', message: 'later', details: { retry: true } } };
      if (this.failOnce.delete(op.op_id)) return { op_id: op.op_id, status: 'error', error: { code: 'internal', message: 'D1' } };
      if (op.route !== 'PUT /api/employees/:id/stays') return { op_id: op.op_id, status: 'error', error: { code: 'validation', message: 'bad' } };
      return this.setStays(op.op_id, op.params.id, op.body);
    });
    if (this.mode === 'drop') throw new OfflineHttpError(0, 'network', 'response lost');
    return { results };
  };

  setStays(op_id: string, id: number, body: SetStaysRequest): SyncOpResult {
    const conflicts = body.days.flatMap((d) => {
      const cur = this.rows.get(`${id}:${d.date}`);
      const exp = d.expected_updated_at !== undefined ? d.expected_updated_at : body.expected_updated_at;
      if (exp === undefined || !cur) return [];
      if (exp !== null && cur.updated_at <= exp) return [];
      return [
        { employee_id: id, date: d.date, field: 'code', server_value: cur.code, your_value: d.code, server_updated_at: cur.updated_at, server_device: cur.device },
      ];
    });
    if (conflicts.length && !body.force) {
      const conflict: ConflictBody = { error: { code: 'conflict', message: 'c' }, conflicts };
      return { op_id, status: 'conflict', conflict };
    }
    const now = this.tick();
    for (const d of body.days) this.rows.set(`${id}:${d.date}`, { code: d.code!, updated_at: now, device: body.device });
    this.applied.push(op_id);
    return { op_id, status: 'ok', result: { ok: true, change_ids: [this.applied.length], updated_at: now } };
  }
}

const stayOp = (id: number, date: string, code: string, expected?: string | null): EnqueueInput => ({
  route: 'PUT /api/employees/:id/stays',
  params: { id },
  body: { expected_updated_at: expected ?? null, days: [{ date, code, ...(expected !== undefined ? { expected_updated_at: expected } : {}) }] },
});

let online = true;
let server: FakeServer;
let storage: MemoryStorage;
let uuidN = 0;
const make = () =>
  new SyncEngine({
    storage,
    transport: server.transport,
    getDevice: () => 'Утас-1',
    isOnline: () => online,
    uuid: () => `op-${++uuidN}`,
  });

beforeEach(() => {
  vi.useFakeTimers();
  online = true;
  server = new FakeServer();
  storage = new MemoryStorage();
  uuidN = 0;
});
afterEach(() => vi.useRealTimers());

describe('SyncEngine', () => {
  it('офлайнд 12 op → онлайн болоход 2 хүсэлтээр (≤10) бүгд, дарааллаар', async () => {
    online = false;
    const e = make();
    for (let i = 1; i <= 12; i++) await e.enqueue(stayOp(i, '2026-12-10', 'A'));
    expect(e.getSyncState().pendingCount).toBe(12);
    expect(server.requests).toHaveLength(0);
    // хадгалагдсан эсэх: шинэ engine ижил storage-оос сэргээнэ
    const e2 = make();
    await e2.init();
    expect(e2.getSyncState().pendingCount).toBe(12);
    online = true;
    const r = await e2.flush();
    expect(r).toMatchObject({ requests: 2, applied: 12, conflicts: 0, remaining: 0 });
    expect(server.requests.map((q) => q.ops.length)).toEqual([10, 2]);
    expect(server.applied).toEqual(Array.from({ length: 12 }, (_, i) => `op-${i + 1}`));
    expect(e2.getSyncState()).toMatchObject({ pendingCount: 0, error: null });
    expect(e2.getSyncState().lastSyncAt).not.toBeNull();
    expect(await storage.getAll('queue')).toHaveLength(0);
  });

  it('online үйл явдал → flush', async () => {
    online = false;
    const listeners: Record<string, () => void> = {};
    const target = { addEventListener: (t: string, f: () => void) => (listeners[t] = f), removeEventListener: () => undefined };
    const e = make();
    e.start(target);
    await e.enqueue(stayOp(1, '2026-12-10', 'A'));
    await vi.advanceTimersByTimeAsync(0);
    expect(server.requests).toHaveLength(0);
    online = true;
    listeners.online();
    await vi.advanceTimersByTimeAsync(0);
    expect(server.applied).toEqual(['op-1']);
    e.stop();
  });

  it('сервер 10-аас бага хязгаартай бол rate_limited үлдсэнийг дараагийн хүсэлтээр', async () => {
    server.limit = 4;
    online = false;
    const e = make();
    for (let i = 1; i <= 6; i++) await e.enqueue(stayOp(i, '2026-12-10', 'A'));
    online = true;
    const r = await e.flush();
    expect(r.applied).toBe(6);
    expect(server.requests.map((q) => q.ops.length)).toEqual([6, 2]);
  });

  it('давтан илгээхэд op_id ижил; хариу гээгдсэн op-ийг давхар бичихгүй', async () => {
    const e = make();
    server.rows.set('7:2026-12-10', { code: 'A', updated_at: '2026-12-01T00:00:00.000Z', device: 'x' });
    server.mode = 'drop';
    await e.enqueue(stayOp(7, '2026-12-10', 'R1', '2026-12-01T00:00:00.000Z'), { flush: false });
    const r1 = await e.flush();
    expect(r1.remaining).toBe(1);
    expect(e.getSyncState().error?.kind).toBe('network');
    expect(server.applied).toEqual(['op-1']); // сервер бичсэн, клиент мэдээгүй
    server.mode = 'ok';
    await vi.advanceTimersByTimeAsync(2_000); // backoff
    expect(server.requests.map((q) => q.ops[0].op_id)).toEqual(['op-1', 'op-1']);
    expect(server.applied).toEqual(['op-1']); // дахин бичээгүй (409 → өөрийн echo)
    expect(e.getSyncState()).toMatchObject({ pendingCount: 0, conflicts: [] });
  });

  it('өөр төхөөрөмжийн шинэ утга → зөрчил (серверийн утгатай), keep_server / retry_mine', async () => {
    const e = make();
    server.rows.set('5:2026-12-10', { code: 'A', updated_at: '2026-12-01T00:00:00.000Z', device: 'x' });
    online = false;
    await e.enqueue(stayOp(5, '2026-12-10', 'D1', '2026-12-01T00:00:00.000Z'));
    // нөгөө төхөөрөмж засна
    server.rows.set('5:2026-12-10', { code: 'R1', updated_at: '2026-12-05T00:00:00.000Z', device: 'Компьютер' });
    online = true;
    const r = await e.flush();
    expect(r).toMatchObject({ conflicts: 1, applied: 0, remaining: 0 });
    const [issue] = e.getSyncState().conflicts;
    expect(issue.kind).toBe('conflict');
    expect(issue.conflict?.conflicts[0]).toMatchObject({ server_value: 'R1', your_value: 'D1', server_device: 'Компьютер' });
    expect(await storage.getAll('issues')).toHaveLength(1);

    const newId = await e.resolveConflict(issue.id, 'retry_mine');
    await e.flush();
    expect(newId).not.toBe(issue.id);
    expect(server.rows.get('5:2026-12-10')?.code).toBe('D1');
    const sent = server.requests.at(-1)!.ops[0] as { body: SetStaysRequest };
    expect(sent.body.days[0].expected_updated_at).toBe('2026-12-05T00:00:00.000Z');
    expect(e.getSyncState().conflicts).toHaveLength(0);
  });

  it('keep_server — миний засварыг хаяна', async () => {
    const e = make();
    server.rows.set('5:2026-12-10', { code: 'R1', updated_at: '2026-12-05T00:00:00.000Z', device: 'Компьютер' });
    await e.enqueue(stayOp(5, '2026-12-10', 'D1', '2026-12-01T00:00:00.000Z'), { flush: false });
    await e.flush();
    await e.resolveConflict(e.getSyncState().conflicts[0].id, 'keep_server');
    expect(e.getSyncState()).toMatchObject({ pendingCount: 0, conflicts: [] });
    expect(server.rows.get('5:2026-12-10')?.code).toBe('R1');
  });

  it('нэг мөрийг дараалалд 2 удаа засвал (ижил хуучин expected) өөрийн зөрчил биш — дахин илгээнэ', async () => {
    const e = make();
    server.rows.set('3:2026-12-10', { code: 'A', updated_at: '2026-12-01T00:00:00.000Z', device: 'x' });
    online = false;
    await e.enqueue(stayOp(3, '2026-12-10', 'R1', '2026-12-01T00:00:00.000Z'));
    await e.enqueue(stayOp(3, '2026-12-10', 'R2', '2026-12-01T00:00:00.000Z'));
    online = true;
    const r = await e.flush();
    expect(r).toMatchObject({ applied: 2, conflicts: 0, remaining: 0 });
    expect(server.rows.get('3:2026-12-10')?.code).toBe('R2');
  });

  it('өмнөх op 5xx-ээр унаж, дараагийн op бичигдсэн бол хуучин утгаар дарахгүй — зөрчил болгоно', async () => {
    const e = make();
    server.rows.set('3:2026-12-10', { code: 'A', updated_at: '2026-12-01T00:00:00.000Z', device: 'x' });
    online = false;
    const first = await e.enqueue(stayOp(3, '2026-12-10', 'R1', '2026-12-01T00:00:00.000Z'));
    await e.enqueue(stayOp(3, '2026-12-10', 'R2', '2026-12-01T00:00:00.000Z'));
    server.failOnce.add(first);
    online = true;
    await e.flush();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(server.rows.get('3:2026-12-10')?.code).toBe('R2');
    expect(e.getSyncState().conflicts.map((c) => c.id)).toEqual([first]);
  });

  it('ижил нэртэй өөр төхөөрөмж нэг өдрийг ижил утгаар зассан — бусад өдрийг чимээгүй хаяхгүй', async () => {
    const e = make();
    const t0 = '2026-12-01T00:00:00.000Z';
    server.rows.set('4:2026-12-10', { code: 'A', updated_at: t0, device: 'x' });
    server.rows.set('4:2026-12-11', { code: 'A', updated_at: t0, device: 'x' });
    online = false;
    await e.enqueue({
      route: 'PUT /api/employees/:id/stays',
      params: { id: 4 },
      body: { expected_updated_at: t0, days: [{ date: '2026-12-10', code: 'R1' }, { date: '2026-12-11', code: 'R2' }] },
    });
    server.rows.set('4:2026-12-10', { code: 'R1', updated_at: '2026-12-05T00:00:00.000Z', device: 'Утас-1' });
    online = true;
    const r = await e.flush();
    expect(r).toMatchObject({ applied: 0, conflicts: 1 });
    expect(server.rows.get('4:2026-12-11')?.code).toBe('A');
  });

  it('401 → зогсоно, дараалал хэвээр, resumeAfterLogin → илгээнэ', async () => {
    const e = make();
    server.mode = '401';
    await e.enqueue(stayOp(1, '2026-12-10', 'A'), { flush: false });
    await e.enqueue(stayOp(2, '2026-12-10', 'A'), { flush: false });
    const r = await e.flush();
    expect(r.remaining).toBe(2);
    expect(e.getSyncState()).toMatchObject({ authRequired: true, pendingCount: 2 });
    expect(e.getSyncState().error?.kind).toBe('auth');
    // нэвтрээгүй байхад дахин оролдохгүй
    await vi.advanceTimersByTimeAsync(120_000);
    expect(server.requests).toHaveLength(0);
    server.mode = 'ok';
    await e.resumeAfterLogin();
    expect(e.getSyncState()).toMatchObject({ authRequired: false, pendingCount: 0, error: null });
  });

  it('500/сүлжээ → backoff-оор дахин оролдоно', async () => {
    const e = make();
    server.mode = '500';
    await e.enqueue(stayOp(1, '2026-12-10', 'A'), { flush: false });
    await e.flush();
    expect(e.getSyncState().error?.kind).toBe('server');
    server.mode = 'ok';
    await vi.advanceTimersByTimeAsync(1_999);
    expect(server.applied).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.applied).toEqual(['op-1']);
  });

  it('сервер татгалзсан (validation) → rejected асуудал', async () => {
    const e = make();
    await e.enqueue({ route: 'POST /api/stays/room-move', body: { employee_id: 1, new_room_no: '101', from_date: '2026-12-10', expected_updated_at: null } }, { flush: false });
    const r = await e.flush();
    expect(r.rejected).toBe(1);
    expect(e.getSyncState().conflicts[0]).toMatchObject({ kind: 'rejected', error: { code: 'validation' } });
  });

  it('импорт дараалалд орохгүй (PRD §6 #14)', async () => {
    const e = make();
    await expect(e.enqueue({ route: 'POST /api/import/commit', body: {} } as unknown as EnqueueInput)).rejects.toBeInstanceOf(OfflineQueueError);
    await expect(e.enqueue({ route: 'POST /api/import/commit', body: {} } as unknown as EnqueueInput)).rejects.toMatchObject({ code: 'online_only' });
    await expect(e.enqueue({ route: 'POST /api/undo', body: {} } as unknown as EnqueueInput)).rejects.toMatchObject({ code: 'unsupported_route' });
    expect(e.getSyncState().pendingCount).toBe(0);
  });

  it('op-д device, queued_at, op_id бөглөнө; subscribe мэдэгдэнэ', async () => {
    online = false;
    const e = make();
    const fn = vi.fn();
    e.subscribe(fn);
    const id = await e.enqueue(stayOp(1, '2026-12-10', 'A'));
    const [q] = await storage.getAll<{ op: { op_id: string; queued_at: string; body: { device: string } } }>('queue');
    expect(q.op).toMatchObject({ op_id: id, body: { device: 'Утас-1' } });
    expect(q.op.queued_at).toMatch(/Z$/);
    expect(fn).toHaveBeenCalled();
  });

  it('хүлээгдэж буй засварыг кэшэлсэн stays-д давхарлана (pending)', async () => {
    online = false;
    const e = make();
    const cache = new ReadCache({ storage, isOnline: () => online, overlay: e.overlay });
    await cache.put('/api/employees/4/stays?month=2026-12', {
      employee: { id: 4, name: 'Б' },
      stays: [{ employee_id: 4, date: '2026-12-10', code: 'A', room_no: '101', raw_room: null, source: 'импорт', planned: false, updated_at: 'u' }],
      totals: {},
    });
    await e.enqueue(stayOp(4, '2026-12-10', 'D1'));
    const r = await cache.call<{ stays: Array<{ code: string; room_no: string }> }>('/api/employees/4/stays?month=2026-12', () => {
      throw new Error('no network');
    });
    expect(r).toMatchObject({ stale: true, pending: true });
    expect(r.data.stays[0]).toMatchObject({ code: 'D1', room_no: '101' });
  });
  it('бөөн ирэлт: зарим ажилтан дүүрсэн өрөөгөөр унавал (sync ok) rejected асуудал → «Миний утгаар» = зөвхөн тэд + нэмэлт ор', async () => {
    const sent: SyncRequest[] = [];
    const e = new SyncEngine({
      storage,
      getDevice: () => 'Утас-1',
      isOnline: () => online,
      uuid: () => `op-${++uuidN}`,
      transport: async (req) => {
        sent.push(JSON.parse(JSON.stringify(req)));
        return {
          results: req.ops.map((op) => ({
            op_id: op.op_id,
            status: 'ok' as const,
            result: {
              ok: true,
              change_ids: [1],
              updated_at: `2026-12-09T00:00:0${sent.length}.000Z`,
              results: [
                { employee_id: 1, ok: true },
                { employee_id: 2, ok: false, reason: 'over_capacity' },
              ],
              warnings: [],
            } as unknown as SyncOpResult['result'],
          })),
        };
      },
    });
    await e.enqueue({
      route: 'POST /api/stays/arrivals',
      params: undefined,
      body: { date: '2026-12-10', code: 'R1', employees: [{ employee_id: 1 }, { employee_id: 2 }] },
    } as unknown as EnqueueInput);
    await e.flush();
    const [issue] = e.getSyncState().conflicts;
    expect(e.getSyncState().pendingCount).toBe(0);
    expect(issue).toMatchObject({ kind: 'rejected', error: { code: 'over_capacity' } });
    expect((issue.op.body as { employees: unknown[] }).employees).toEqual([{ employee_id: 2 }]);
    await e.resolveConflict(issue.id, 'retry_mine', { body: { allow_over_capacity: true } });
    await e.flush();
    expect(sent[1].ops[0].body).toMatchObject({ allow_over_capacity: true, employees: [{ employee_id: 2 }] });
  });
});

describe('гарах үеийн цэвэрлэгээ (A09-3 S8)', () => {
  it('clearOfflineData: кэш, дараалал, зөрчил, meta + SW pages-* кэш устна', async () => {
    const { initOffline, clearOfflineData } = await import('./offline-client');
    online = false;
    const c = initOffline({ getDevice: () => 'Утас-1', storage, transport: server.transport, isOnline: () => online, autoStart: false });
    await c.engine.enqueue(stayOp(1, '2026-12-10', 'A'));
    await c.cache.put('/api/rooms?date=2026-12-10', { rooms: [] });
    await storage.put('issues', 'x', { id: 'x' });
    await storage.put('meta', 'last_sync_at', '2026-12-09T00:00:00Z');
    const deleted: string[] = [];
    vi.stubGlobal('caches', {
      keys: async () => ['shell-v2', 'static-v2', 'pages-v2', 'pages-v1'],
      delete: async (k: string) => (deleted.push(k), true),
    });
    try {
      await clearOfflineData();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(c.engine.getSyncState()).toMatchObject({ pendingCount: 0, conflicts: [], lastSyncAt: null });
    for (const s of ['cache', 'queue', 'issues', 'meta'] as const) expect(await storage.getAll(s)).toHaveLength(0);
    expect(deleted).toEqual(['pages-v2', 'pages-v1']);
    c.stop();
  });

  it('IndexedDB гацвал timeout-оор үргэлжилнэ: санах ой хоосорч, camp-offline санг устгах оролдлого', async () => {
    const { initOffline, clearOfflineData } = await import('./offline-client');
    online = false;
    const c = initOffline({ getDevice: () => 'Утас-1', storage, transport: server.transport, isOnline: () => online, autoStart: false });
    await c.engine.enqueue(stayOp(1, '2026-12-10', 'A'));
    expect(c.engine.getSyncState().pendingCount).toBe(1);
    storage.clear = () => new Promise<void>(() => undefined); // хэзээ ч дуусахгүй (blocked)
    const deleteDatabase = vi.fn();
    vi.stubGlobal('indexedDB', { deleteDatabase });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const p = clearOfflineData();
      await vi.advanceTimersByTimeAsync(3_000);
      await p;
      expect(warn).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      warn.mockRestore();
    }
    expect(deleteDatabase).toHaveBeenCalledWith('camp-offline');
    expect(c.engine.getSyncState()).toMatchObject({ pendingCount: 0, conflicts: [], lastSyncAt: null });
    c.stop();
  });
});
