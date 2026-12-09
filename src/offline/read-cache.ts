// A08-2: GET хариуны кэш (IndexedDB 'cache'). Сүлжээ эхэлж → сүлжээгүй/сүлжээний алдаа/5xx үед сүүлийн амжилттай хариу.
// Нэвтрэлтийн зам хэзээ ч кэшлэгдэхгүй.
import { classifyError, fetchJson, type FetchJsonOptions } from './transport';
import type { OfflineStorage } from './storage';

export interface CacheEntry<T = unknown> {
  key: string;
  data: T;
  /** UTC ISO */
  cachedAt: string;
}

export interface CachedResult<T> {
  data: T;
  /** true = кэшээс (сүлжээгүй эсвэл алдаа) */
  stale: boolean;
  /** Кэшэлсэн цаг (UTC ISO); сүлжээнээс шинээр бол одоогийн цаг */
  cachedAt: string | null;
  /** Илгээгээгүй засвар давхарласан/хамааралтай */
  pending: boolean;
}

/** Кэшлэх боломжтой зам: `/api/*` GET, нэвтрэлт/синк/импорт/health биш. */
export function isCacheablePath(path: string): boolean {
  const p = path.split('?')[0];
  return p.startsWith('/api/') && !/^\/api\/(auth|sync|import|health)(\/|$)/.test(p);
}

/** Түлхүүр = path + эрэмбэлсэн query (`?b=1&a=2` = `?a=2&b=1`). */
export function cacheKey(path: string): string {
  const i = path.indexOf('?');
  if (i < 0) return path;
  const sp = new URLSearchParams(path.slice(i + 1));
  const entries = [...sp.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const q = new URLSearchParams(entries).toString();
  return q ? `${path.slice(0, i)}?${q}` : path.slice(0, i);
}

export class OfflineCacheMissError extends Error {
  readonly code = 'offline_no_cache';
  constructor(readonly key: string) {
    super('Сүлжээгүй байна, энэ мэдээлэл төхөөрөмжид хадгалагдаагүй.');
    this.name = 'OfflineCacheMissError';
  }
}

export interface ReadCacheOptions {
  storage: OfflineStorage;
  isOnline?: () => boolean;
  now?: () => Date;
  /** Хүлээгдэж буй засвар давхарлах (SyncEngine.overlay) */
  overlay?: <T>(key: string, data: T) => { data: T; pending: boolean };
  /** Кэшийн дээд мөр (хамгийн хуучныг хасна) */
  maxEntries?: number;
}

export class ReadCache {
  private readonly storage: OfflineStorage;
  private readonly isOnline: () => boolean;
  private readonly now: () => Date;
  private readonly maxEntries: number;
  private puts = 0;
  overlay?: ReadCacheOptions['overlay'];

  constructor(opts: ReadCacheOptions) {
    this.storage = opts.storage;
    this.isOnline = opts.isOnline ?? defaultIsOnline;
    this.now = opts.now ?? (() => new Date());
    this.overlay = opts.overlay;
    this.maxEntries = opts.maxEntries ?? 300;
  }

  private finish<T>(key: string, data: T, stale: boolean, cachedAt: string | null): CachedResult<T> {
    const o = this.overlay ? this.overlay(key, data) : { data, pending: false };
    return { data: o.data, stale, cachedAt, pending: o.pending };
  }

  /**
   * Сүлжээ эхэлж (`loader`), амжилттай бол кэшлэнэ. Сүлжээгүй / сүлжээний алдаа / 5xx / 429 → кэш (stale=true).
   * 401, 4xx → алдааг дамжуулна (нэвтрэх, буруу хүсэлт). Кэш байхгүй бол анхны алдаа (офлайнд OfflineCacheMissError).
   */
  async call<T>(path: string, loader: () => Promise<T>): Promise<CachedResult<T>> {
    const key = cacheKey(path);
    const cacheable = isCacheablePath(key);
    if (!this.isOnline() && cacheable) {
      const hit = await this.peek<T>(key);
      if (hit) return this.finish(key, hit.data, true, hit.cachedAt);
      // navigator.onLine худал байж болно — сүлжээгээр оролдоно
    }
    try {
      const data = await loader();
      const cachedAt = this.now().toISOString();
      if (cacheable) await this.put(key, data, cachedAt).catch(() => undefined);
      return this.finish(key, data, false, cachedAt);
    } catch (e) {
      const kind = classifyError(e);
      if (!cacheable || (kind !== 'network' && kind !== 'retry')) throw e;
      const hit = await this.peek<T>(key);
      if (hit) return this.finish(key, hit.data, true, hit.cachedAt);
      if (kind === 'network') throw new OfflineCacheMissError(key);
      throw e;
    }
  }

  /** `fetch`-ээр татах (L2-ийн `api()`-гүй орчин, скрипт). */
  fetchJson<T>(path: string, opts: Omit<FetchJsonOptions, 'method' | 'body'> = {}): Promise<CachedResult<T>> {
    return this.call(path, () => fetchJson<T>(path, opts));
  }

  async peek<T>(path: string): Promise<CacheEntry<T> | undefined> {
    try {
      return await this.storage.get<CacheEntry<T>>('cache', cacheKey(path));
    } catch {
      return undefined;
    }
  }

  async put<T>(path: string, data: T, cachedAt = this.now().toISOString()): Promise<void> {
    const key = cacheKey(path);
    await this.storage.put<CacheEntry<T>>('cache', key, { key, data, cachedAt });
    if (++this.puts % 25 === 0) await this.prune();
  }

  async prune(): Promise<void> {
    const all = await this.storage.getAll<CacheEntry>('cache');
    if (all.length <= this.maxEntries) return;
    all.sort((a, b) => (a.cachedAt < b.cachedAt ? -1 : 1));
    for (const e of all.slice(0, all.length - this.maxEntries)) await this.storage.delete('cache', e.key);
  }

  clear(): Promise<void> {
    return this.storage.clear('cache');
  }
}

export function defaultIsOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}
