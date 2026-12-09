// A08-2: офлайн засварын дараалал + синк (PRD §6 #14, «2 хэрэглэгч зэрэг засах»).
//  - enqueue: op-ийг (client op_id uuid, created_at, device, expected_updated_at) хадгална; импорт ✖.
//  - flush: `/api/sync`-ээр ≤10 op/хүсэлт (worker/src/api/sync.ts OPS_PER_REQUEST), дарааллаар.
//    ok → хасна; conflict → issues (серверийн утгатай, UI харуулна); rate_limited/сүлжээ/5xx → үлдээж backoff;
//    401 → зогсоно (дараалал хэвээр), authRequired=true → нэвтэрсний дараа resumeAfterLogin().
//  - Давтан илгээхэд op_id ижил. Сервер op_id-аар давхардал шалгадаггүй тул хариу гээгдсэн op-ийн «өөрийн зөрчил»-ийг
//    (энэ төхөөрөмж, ижил утга) бичигдсэн гэж үзнэ; энэ клиентийн өмнөх op-оос үүссэн зөрчлийг expected-ийг шинэчилж дахин илгээнэ.
import type { ConflictBody, SyncOp, SyncOpResult } from '@/domain/types/api';

import { applyPendingOps, assertQueueable, isEchoReplay, isSelfInflicted, movementFailures, rebaseOp, REBASE_ROUTES } from './ops';
import { defaultIsOnline } from './read-cache';
import type { OfflineStorage } from './storage';
import { classifyError, type SyncTransport } from './transport';

/** worker/src/api/sync.ts-ийн OPS_PER_REQUEST */
export const SYNC_CHUNK = 10;

export interface QueuedOp {
  seq: number;
  op: SyncOp;
  /** UTC ISO — дараалалд орсон цаг (= op.queued_at) */
  created_at: string;
  device: string;
  attempts: number;
  /** Өөрийн өмнөх засвараас үүссэн зөрчлийг автоматаар дахин илгээсэн тоо */
  rebases?: number;
  last_error?: { code: string; message: string };
}

/** UI-д харуулах асуудал: зөрчил (серверийн шинэ утга) эсвэл сервер татгалзсан (validation/not_found/over_capacity). */
export interface SyncIssue {
  /** = op.op_id */
  id: string;
  kind: 'conflict' | 'rejected';
  op: SyncOp;
  conflict?: ConflictBody;
  error?: { code: string; message: string; details?: Record<string, unknown> };
  /** Бөөн ирэлт/явалтын зөрчилгүй хэсэг аль хэдийн бичигдсэн бол түүний хариу */
  partial_result?: unknown;
  device: string;
  /** UTC ISO */
  at: string;
}

export interface SyncError {
  kind: 'network' | 'auth' | 'server';
  message: string;
}

export interface SyncState {
  /** init() дууссан */
  ready: boolean;
  online: boolean;
  syncing: boolean;
  pendingCount: number;
  conflicts: readonly SyncIssue[];
  /** Сүүлд амжилттай синк хийсэн цаг (UTC ISO) */
  lastSyncAt: string | null;
  error: SyncError | null;
  /** 401 — дахин нэвтрэх хэрэгтэй (дараалал хадгалагдсан) */
  authRequired: boolean;
}

export interface FlushResult {
  requests: number;
  applied: number;
  conflicts: number;
  rejected: number;
  remaining: number;
}

/** enqueue-ийн оролт: op_id/queued_at автоматаар; body.device хоосон бол getDevice(). */
export type EnqueueInput = SyncOp extends infer U
  ? U extends { body: infer B }
    ? Omit<U, 'op_id' | 'queued_at' | 'body'> & { op_id?: string; body: Omit<B, 'device'> & { device?: string } }
    : never
  : never;

export interface WindowEvents {
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
}

export interface SyncEngineOptions {
  storage: OfflineStorage;
  transport: SyncTransport;
  /** Төхөөрөмжийн нэр (L2: src/api/device.ts getDevice) */
  getDevice: () => string;
  isOnline?: () => boolean;
  now?: () => Date;
  uuid?: () => string;
  chunkSize?: number;
  /** Backoff: base·2^n, дээд max (мс) */
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  /** Хүлээгдэж буй op байхад давтан оролдох (мс) */
  periodicMs?: number;
  /** Өөрийн бичилтийн updated_at-ийг хэдийг санах */
  ownWritesMax?: number;
}

const META_OWN = 'own_writes';
const META_LAST = 'last_sync_at';

interface OwnWrite {
  at: string;
  seq: number;
}

const issueSort = (a: SyncIssue, b: SyncIssue) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);

export class SyncEngine {
  private readonly o: Required<Omit<SyncEngineOptions, 'storage' | 'transport' | 'getDevice'>> &
    Pick<SyncEngineOptions, 'storage' | 'transport' | 'getDevice'>;
  private queue: QueuedOp[] = [];
  private issues: SyncIssue[] = [];
  /** Өөрийн амжилттай бичилтийн updated_at + тэр op-ийн seq (зөвхөн өмнөх op-оос үүссэн зөрчлийг дахин илгээнэ) */
  private ownWrites: OwnWrite[] = [];
  private seq = 0;
  private state: SyncState = {
    ready: false,
    online: true,
    syncing: false,
    pendingCount: 0,
    conflicts: [],
    lastSyncAt: null,
    error: null,
    authRequired: false,
  };
  private readonly listeners = new Set<() => void>();
  private inflight: Promise<FlushResult> | null = null;
  private initp: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private periodicTimer: ReturnType<typeof setInterval> | null = null;
  private failures = 0;
  private detach: (() => void) | null = null;

  constructor(opts: SyncEngineOptions) {
    this.o = {
      isOnline: defaultIsOnline,
      now: () => new Date(),
      uuid: () => globalThis.crypto.randomUUID(),
      chunkSize: SYNC_CHUNK,
      backoffBaseMs: 2_000,
      backoffMaxMs: 60_000,
      periodicMs: 30_000,
      ownWritesMax: 200,
      ...opts,
    };
    this.state = { ...this.state, online: this.o.isOnline() };
  }

  // ── Төлөв ──

  getSyncState = (): SyncState => this.state;

  /** Одоо сүлжээтэй эсэх (navigator.onLine эсвэл тарьсан функц) */
  isOnline = (): boolean => this.o.isOnline();

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private set(patch: Partial<SyncState>) {
    this.state = {
      ...this.state,
      ...patch,
      pendingCount: this.queue.length,
      conflicts: this.issues,
    };
    this.listeners.forEach((fn) => fn());
  }

  /** Хүлээгдэж буй op-ууд (дарааллаар) */
  pendingOps(): readonly SyncOp[] {
    return this.queue.map((q) => q.op);
  }

  /** ReadCache-д: хүлээгдэж буй засварыг GET хариунд давхарлана */
  overlay = <T>(key: string, data: T) => applyPendingOps(key, data, this.pendingOps());

  // ── Эхлүүлэх ──

  init(): Promise<void> {
    this.initp ??= (async () => {
      const [queue, issues, own, last] = await Promise.all([
        this.o.storage.getAll<QueuedOp>('queue'),
        this.o.storage.getAll<SyncIssue>('issues'),
        this.o.storage.get<Array<OwnWrite | string>>('meta', META_OWN),
        this.o.storage.get<string>('meta', META_LAST),
      ]);
      // init-ээс өмнө enqueue хийсэн бол давхардуулахгүй
      const known = new Set(this.queue.map((q) => q.op.op_id));
      this.queue = [...queue.filter((q) => !known.has(q.op.op_id)), ...this.queue].sort((a, b) => a.seq - b.seq);
      this.issues = issues.sort(issueSort);
      // хуучин хэлбэр (string) → seq мэдэгдэхгүй = автомат дахин илгээлтэд ашиглахгүй
      this.ownWrites = (own ?? []).map((w) => (typeof w === 'string' ? { at: w, seq: Number.MAX_SAFE_INTEGER } : w));
      // seq сесс хооронд өсөх ёстой (ownWrites-ийн seq-тэй харьцуулна)
      const knownSeqs = this.ownWrites.map((w) => w.seq).filter((n) => n < Number.MAX_SAFE_INTEGER);
      this.seq = Math.max(this.seq, 0, ...this.queue.map((q) => q.seq), ...knownSeqs);
      this.set({ ready: true, lastSyncAt: last ?? null, online: this.o.isOnline() });
    })();
    return this.initp;
  }

  /**
   * Хөтөчийн үйл явдалд холбоно: `online` → flush, `offline` → төлөв, `visibilitychange`/`focus` → flush;
   * эхлэхэд flush; хүлээгдэж буй op байхад periodicMs тутам. Буцаах функц = салгах.
   */
  start(target: WindowEvents | null = typeof window !== 'undefined' ? window : null): () => void {
    this.stop();
    const onOnline = () => {
      this.set({ online: true });
      this.failures = 0;
      void this.flush();
    };
    const onOffline = () => this.set({ online: false });
    const onWake = () => {
      if (this.queue.length) void this.flush();
    };
    target?.addEventListener('online', onOnline);
    target?.addEventListener('offline', onOffline);
    target?.addEventListener('focus', onWake);
    this.periodicTimer = setInterval(() => {
      const online = this.o.isOnline();
      if (online !== this.state.online) this.set({ online });
      if (this.queue.length && !this.retryTimer) void this.flush();
    }, this.o.periodicMs);
    this.detach = () => {
      target?.removeEventListener('online', onOnline);
      target?.removeEventListener('offline', onOffline);
      target?.removeEventListener('focus', onWake);
    };
    void this.init().then(() => this.flush());
    return () => this.stop();
  }

  stop() {
    this.detach?.();
    this.detach = null;
    if (this.periodicTimer) clearInterval(this.periodicTimer);
    this.periodicTimer = null;
    this.clearRetry();
  }

  /** Гарах үед: дараалал, зөрчил, meta-г (санах ой + хадгалалт) бүрэн цэвэрлэнэ. Илгээж буй flush-ийг хүлээнэ. */
  async resetForLogout(): Promise<void> {
    await this.init();
    await this.inflight?.catch(() => undefined);
    this.forgetMemory();
    await Promise.all([this.o.storage.clear('queue'), this.o.storage.clear('issues'), this.o.storage.clear('meta')]);
    this.set({ lastSyncAt: null, error: null });
  }

  /** Санах ой дахь дараалал/зөрчлийг хаяна (хадгалалтад хүрэхгүй) — IndexedDB гацсан үед гарах замд. */
  forgetMemory(): void {
    this.clearRetry();
    this.queue = [];
    this.issues = [];
    this.ownWrites = [];
    this.failures = 0;
    this.set({ lastSyncAt: null, error: null });
  }

  // ── Дараалал ──

  /** Засварыг дараалалд нэмнэ (сүлжээтэй бол шууд илгээж эхэлнэ). Буцаах = op_id. Импорт → OfflineQueueError('online_only'). */
  async enqueue(input: EnqueueInput, opts: { flush?: boolean } = {}): Promise<string> {
    assertQueueable(input.route);
    await this.init();
    const device = (input.body.device ?? '').trim() || this.o.getDevice();
    const created_at = this.o.now().toISOString();
    const op = { ...input, op_id: input.op_id || this.o.uuid(), queued_at: created_at, body: { ...input.body, device } } as SyncOp;
    const q: QueuedOp = { seq: ++this.seq, op, created_at, device, attempts: 0 };
    await this.o.storage.put('queue', op.op_id, q);
    this.queue.push(q);
    this.set({});
    if (opts.flush !== false && this.o.isOnline() && !this.state.authRequired) void this.flush();
    return op.op_id;
  }

  private async removeQueued(op_id: string) {
    this.queue = this.queue.filter((q) => q.op.op_id !== op_id);
    await this.o.storage.delete('queue', op_id);
  }

  private async addIssue(issue: SyncIssue) {
    this.issues = [...this.issues.filter((i) => i.id !== issue.id), issue].sort(issueSort);
    await this.o.storage.put('issues', issue.id, issue);
  }

  /** Бөөн ирэлт/явалтын хэсэгчилсэн амжилтгүй ажилтнуудыг UI-д харуулна (офлайнд toast харагдаагүй). */
  private async addMovementFailures(q: QueuedOp, id: string, result: unknown, at: string) {
    const f = movementFailures(q.op, result);
    if (!f) return;
    await this.addIssue({ id, kind: 'rejected', op: f.op, error: f.error, partial_result: result, device: q.device, at });
  }

  private async rememberOwnWrite(updated_at: string | undefined, seq: number) {
    if (!updated_at || this.ownWrites.some((w) => w.at === updated_at)) return;
    this.ownWrites = [...this.ownWrites, { at: updated_at, seq }].slice(-this.o.ownWritesMax);
    await this.o.storage.put('meta', META_OWN, this.ownWrites);
  }

  // ── Синк ──

  /** Дарааллыг илгээнэ (нэг зэрэг нэг л flush). */
  flush(): Promise<FlushResult> {
    this.inflight ??= this.doFlush().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private clearRetry() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private scheduleRetry() {
    this.clearRetry();
    const delay = Math.min(this.o.backoffMaxMs, this.o.backoffBaseMs * 2 ** Math.min(this.failures, 16));
    this.failures++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flush();
    }, delay);
  }

  private async doFlush(): Promise<FlushResult> {
    await this.init();
    const r: FlushResult = { requests: 0, applied: 0, conflicts: 0, rejected: 0, remaining: this.queue.length };
    const online = this.o.isOnline();
    if (!online || this.state.authRequired || !this.queue.length) {
      this.set({ online });
      return r;
    }
    this.clearRetry();
    this.set({ syncing: true, online: true });
    let error: SyncError | null = null;
    try {
      while (this.queue.length) {
        const chunk = this.queue.slice(0, this.o.chunkSize);
        let results: SyncOpResult[];
        try {
          const res = await this.o.transport({ device: this.o.getDevice(), ops: chunk.map((q) => q.op) });
          results = Array.isArray(res?.results) ? res.results : [];
          r.requests++;
        } catch (e) {
          const kind = classifyError(e);
          const message = (e as Error)?.message || 'Алдаа';
          if (kind === 'auth') {
            this.set({ authRequired: true });
            error = { kind: 'auth', message: 'Нэвтрэх хугацаа дууссан. Дахин нэвтэрсний дараа засварууд илгээгдэнэ.' };
          } else {
            error = { kind: kind === 'network' || kind === 'abort' ? 'network' : 'server', message };
            this.scheduleRetry();
          }
          break;
        }
        const now = this.o.now().toISOString();
        await this.o.storage.put('meta', META_LAST, now);
        this.set({ lastSyncAt: now });
        const device = this.o.getDevice();
        const byId = new Map(results.map((x) => [x.op_id, x]));
        let progressed = false;
        let retryLater = false;
        for (const q of chunk) {
          const res = byId.get(q.op.op_id);
          if (!res) {
            retryLater = true;
            continue;
          }
          if (res.status === 'ok') {
            await this.rememberOwnWrite(res.result?.updated_at, q.seq);
            await this.removeQueued(q.op.op_id);
            r.applied++;
            progressed = true;
            await this.addMovementFailures(q, q.op.op_id, res.result, now);
          } else if (res.status === 'conflict') {
            progressed = true;
            const partial = res.result as { updated_at?: string } | undefined;
            if (partial?.updated_at) await this.rememberOwnWrite(partial.updated_at, q.seq);
            // зөрчилгүй хэсгийн бусад шалтгаанаар унасан ажилтнууд (дүүрсэн өрөө г.м.) — тусдаа асуудал
            await this.addMovementFailures(q, `${q.op.op_id}:failed`, res.result, now);
            // Зөвхөн ЭНЭ op-оос өмнөх (seq бага) өөрийн бичилт: дараагийн op аль хэдийн бичигдсэн бол (энэ op 5xx/дахин
            // илгээгдсэн) хуучин утгаар дарахгүй — UI-д зөрчил болгоно.
            const earlierOwn = new Set(this.ownWrites.filter((w) => w.seq < q.seq).map((w) => w.at));
            if (isEchoReplay(q.op, res.conflict, q.device) || isEchoReplay(q.op, res.conflict, device)) {
              // хариу гээгдсэн өмнөх илгээлт аль хэдийн бичигдсэн
              await this.removeQueued(q.op.op_id);
              r.applied++;
            } else if (
              res.conflict &&
              REBASE_ROUTES.includes(q.op.route) &&
              isSelfInflicted(res.conflict, earlierOwn) &&
              (q.rebases ?? 0) < 3
            ) {
              // энэ клиентийн өмнөх op-оос үүссэн → expected-ийг шинэчилж дахин
              const next: QueuedOp = { ...q, op: rebaseOp(q.op, res.conflict), rebases: (q.rebases ?? 0) + 1 };
              this.queue = this.queue.map((x) => (x.op.op_id === q.op.op_id ? next : x));
              await this.o.storage.put('queue', q.op.op_id, next);
            } else {
              await this.addIssue({
                id: q.op.op_id,
                kind: 'conflict',
                op: q.op,
                conflict: res.conflict,
                ...(res.result ? { partial_result: res.result } : {}),
                device: q.device,
                at: now,
              });
              await this.removeQueued(q.op.op_id);
              r.conflicts++;
            }
          } else {
            const code = res.error?.code ?? 'internal';
            if (code === 'rate_limited') continue; // дараагийн хүсэлтээр (progressed=false бол backoff)
            if (code === 'internal' || code === 'unauthorized') {
              const next = { ...q, attempts: q.attempts + 1, last_error: { code, message: res.error?.message ?? '' } };
              this.queue = this.queue.map((x) => (x.op.op_id === q.op.op_id ? next : x));
              await this.o.storage.put('queue', q.op.op_id, next);
              retryLater = true;
              if (code === 'unauthorized') this.set({ authRequired: true });
              continue;
            }
            await this.addIssue({ id: q.op.op_id, kind: 'rejected', op: q.op, error: res.error, device: q.device, at: now });
            await this.removeQueued(q.op.op_id);
            r.rejected++;
            progressed = true;
          }
        }
        this.set({});
        if (this.state.authRequired) {
          error = { kind: 'auth', message: 'Нэвтрэх хугацаа дууссан. Дахин нэвтэрсний дараа засварууд илгээгдэнэ.' };
          break;
        }
        if (retryLater || !progressed) {
          error = { kind: 'server', message: 'Зарим засвар илгээгдээгүй, дахин оролдоно.' };
          this.scheduleRetry();
          break;
        }
        this.failures = 0;
      }
    } finally {
      r.remaining = this.queue.length;
      this.set({ syncing: false, error });
    }
    return r;
  }

  /** Нэвтэрсний дараа: authRequired-ийг цэвэрлэж дахин илгээнэ. */
  resumeAfterLogin(): Promise<FlushResult> {
    this.failures = 0;
    this.set({ authRequired: false, error: null });
    return this.flush();
  }

  // ── Зөрчил шийдэх ──

  /**
   * keep_server = миний засварыг хаяна (серверийн утга үлдэнэ).
   * retry_mine  = серверийн updated_at-ийг expected болгож дахин дараалалд (зөрчилтэй ажилтан/өдрүүд л).
   *               `body` өгвөл тэр талбаруудыг дарна (жнь `{ allow_over_capacity: true }`, `{ force: true }`).
   */
  async resolveConflict(id: string, action: 'keep_server' | 'retry_mine', patch?: { body?: Record<string, unknown> }): Promise<string | null> {
    await this.init();
    const issue = this.issues.find((i) => i.id === id);
    if (!issue) return null;
    this.issues = this.issues.filter((i) => i.id !== id);
    await this.o.storage.delete('issues', id);
    if (action === 'keep_server') {
      this.set({});
      return null;
    }
    const base = issue.conflict ? rebaseOp(issue.op, issue.conflict) : issue.op;
    const body = { ...(base.body as object), ...(patch?.body ?? {}) } as Record<string, unknown>;
    const { op_id: _old, queued_at: _q, ...rest } = base as SyncOp & Record<string, unknown>;
    void _old;
    void _q;
    // шинэ op_id: өмнөх илгээлтээс ялгана (сервер/лог дээр тусдаа үйлдэл)
    return this.enqueue({ ...(rest as object), body: { ...body, device: issue.device } } as EnqueueInput);
  }

  /** Бүх асуудлыг устгах / дарааллыг хоослох — зөвхөн хэрэглэгчийн шууд үйлдлээр. */
  async clearAll(): Promise<void> {
    await Promise.all([this.o.storage.clear('queue'), this.o.storage.clear('issues')]);
    this.queue = [];
    this.issues = [];
    this.set({ error: null });
  }
}
