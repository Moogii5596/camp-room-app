// A08-2: офлайн хадгалалтын интерфейс. Браузерт IndexedDB (`idb-storage.ts`), тестэд санах ой (`MemoryStorage`).
// Утга бүр JSON-оор цуваажих ёстой (structured clone).

/** cache = GET хариу (түлхүүр = path+query); queue = илгээгээгүй засвар; issues = зөрчил/татгалзсан засвар; meta = бусад */
export type StoreName = 'cache' | 'queue' | 'issues' | 'meta';
export const STORE_NAMES: readonly StoreName[] = ['cache', 'queue', 'issues', 'meta'];

export interface OfflineStorage {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  put<T>(store: StoreName, key: string, value: T): Promise<void>;
  delete(store: StoreName, key: string): Promise<void>;
  getAll<T>(store: StoreName): Promise<T[]>;
  clear(store: StoreName): Promise<void>;
}

/** Санах ойн хадгалалт — тест, IndexedDB-гүй орчин (SSR, хуучин хөтөч). Утгыг хуулж хадгална. */
export class MemoryStorage implements OfflineStorage {
  private readonly data = new Map<StoreName, Map<string, string>>();

  private s(store: StoreName) {
    let m = this.data.get(store);
    if (!m) this.data.set(store, (m = new Map()));
    return m;
  }
  async get<T>(store: StoreName, key: string) {
    const v = this.s(store).get(key);
    return v === undefined ? undefined : (JSON.parse(v) as T);
  }
  async put<T>(store: StoreName, key: string, value: T) {
    this.s(store).set(key, JSON.stringify(value));
  }
  async delete(store: StoreName, key: string) {
    this.s(store).delete(key);
  }
  async getAll<T>(store: StoreName) {
    return [...this.s(store).values()].map((v) => JSON.parse(v) as T);
  }
  async clear(store: StoreName) {
    this.s(store).clear();
  }
}
