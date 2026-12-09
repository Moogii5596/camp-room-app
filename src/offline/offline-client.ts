// A08-2: апп даяарх нэг офлайн клиент (IndexedDB + ReadCache + SyncEngine). L2 апп эхлэхэд `initOffline(...)` дуудна.
import { hasIndexedDb, IndexedDbStorage, OFFLINE_DB_NAME } from './idb-storage';
import { isQueueableRoute } from './ops';
import { ReadCache, defaultIsOnline, type CachedResult } from './read-cache';
import { MemoryStorage, type OfflineStorage } from './storage';
import { SyncEngine, type EnqueueInput, type FlushResult, type SyncState } from './sync-engine';
import { classifyError, fetchSyncTransport, type SyncTransport } from './transport';

export interface InitOfflineOptions {
  /** Төхөөрөмжийн нэр — L2: `getDevice` (src/api/device.ts) */
  getDevice: () => string;
  /** L2: `(body) => api('POST /api/sync', { body })`. Анхдагч = fetch. */
  transport?: SyncTransport;
  storage?: OfflineStorage;
  isOnline?: () => boolean;
  /** false = үйл явдал/таймер холбохгүй (тест, SSR) */
  autoStart?: boolean;
}

interface OfflineClient {
  storage: OfflineStorage;
  cache: ReadCache;
  engine: SyncEngine;
  stop: () => void;
}

let client: OfflineClient | null = null;

/** Апп эхлэхэд нэг удаа (дахин дуудвал өмнөхийг зогсооно). */
export function initOffline(opts: InitOfflineOptions): OfflineClient {
  client?.stop();
  const storage = opts.storage ?? (hasIndexedDb() ? new IndexedDbStorage() : new MemoryStorage());
  const isOnline = opts.isOnline ?? defaultIsOnline;
  const engine = new SyncEngine({ storage, transport: opts.transport ?? fetchSyncTransport(), getDevice: opts.getDevice, isOnline });
  const cache = new ReadCache({ storage, isOnline, overlay: engine.overlay });
  const manual = opts.autoStart === false || typeof window === 'undefined';
  const stop = manual ? () => engine.stop() : engine.start();
  if (manual) void engine.init();
  client = { storage, cache, engine, stop };
  return client;
}

export function getOffline(): OfflineClient {
  return (client ??= initOffline({ getDevice: () => 'тодорхойгүй', autoStart: false }));
}

/** GET (fetch-ээр): сүлжээ эхэлж, сүлжээгүй бол кэш. `{ data, stale, cachedAt, pending }` */
export function cachedFetchJson<T>(path: string): Promise<CachedResult<T>> {
  return getOffline().cache.fetchJson<T>(path);
}

/** GET (өөрийн loader-аар, жнь L2-ийн `api()`): түлхүүр = path+query. */
export function cachedCall<T>(path: string, loader: () => Promise<T>): Promise<CachedResult<T>> {
  return getOffline().cache.call(path, loader);
}

/** IndexedDB гацвал (өөр tab `blocked` г.м.) гарах замыг хүлээлгэхгүй. */
export const CLEAR_TIMEOUT_MS = 3000;

/**
 * Гарах үед төхөөрөмж дээрх өгөгдлийг устгана: уншилтын кэш, засварын дараалал, зөрчил, meta (IndexedDB) +
 * Service Worker-ийн `pages-*` кэш (навигацийн HTML). Shell/static кэш (өгөгдөлгүй) үлдэнэ.
 * `timeoutMs`-д дуусахгүй бол лог бичиж үргэлжилнэ: санах ойг хаяж, `camp-offline` санг fire-and-forget устгана.
 */
export async function clearOfflineData(timeoutMs = CLEAR_TIMEOUT_MS): Promise<void> {
  const { engine, cache } = getOffline();
  const work = (async () => {
    await Promise.all([engine.resetForLogout(), cache.clear()]);
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith('pages-')).map((k) => caches.delete(k)));
    }
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });
  try {
    if ((await Promise.race([work.then(() => 'done' as const), timedOut])) === 'done') return;
  } finally {
    clearTimeout(timer);
  }
  work.catch(() => undefined); // хожуу дуусах/унах нь unhandled rejection болохгүй
  console.warn(`Офлайн өгөгдөл ${timeoutMs} мс-д цэвэрлэгдсэнгүй — санг устгаж үргэлжилнэ`);
  engine.forgetMemory();
  try {
    if (typeof indexedDB !== 'undefined') indexedDB.deleteDatabase(OFFLINE_DB_NAME);
  } catch (e) {
    console.warn('camp-offline санг устгаж чадсангүй', e);
  }
}

export const enqueue = (input: EnqueueInput) => getOffline().engine.enqueue(input);
export const flush = (): Promise<FlushResult> => getOffline().engine.flush();
export const resolveConflict = (id: string, action: 'keep_server' | 'retry_mine', patch?: { body?: Record<string, unknown> }) =>
  getOffline().engine.resolveConflict(id, action, patch);
export const resumeAfterLogin = () => getOffline().engine.resumeAfterLogin();
export const getSyncState = (): SyncState => getOffline().engine.getSyncState();
export const subscribeSync = (fn: () => void) => getOffline().engine.subscribe(fn);

export type SubmitResult<T> = { queued: false; data: T } | { queued: true; op_id: string };

/**
 * Бичих үйлдэл: сүлжээтэй + дараалал хоосон → шууд `call()` (409 ConflictError-ийг UI шууд харуулна).
 * Сүлжээгүй, дараалал хоосон биш (дараалал хадгална) эсвэл сүлжээний алдаа → дараалалд. Импорт → шууд call (онлайн л).
 */
export async function submitWrite<T>(input: EnqueueInput, call: () => Promise<T>): Promise<SubmitResult<T>> {
  if (!isQueueableRoute(input.route)) return { queued: false, data: await call() };
  const { engine } = getOffline();
  await engine.init();
  const s = engine.getSyncState();
  if (engine.isOnline() && s.pendingCount === 0) {
    try {
      return { queued: false, data: await call() };
    } catch (e) {
      if (classifyError(e) !== 'network') throw e;
    }
  }
  return { queued: true, op_id: await engine.enqueue(input) };
}
