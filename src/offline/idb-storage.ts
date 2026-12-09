// A08-2: IndexedDB хэрэгжүүлэлт (вэб/PWA). Нэг сан `camp-offline`, store бүр = StoreName (out-of-line түлхүүр).
import { STORE_NAMES, type OfflineStorage, type StoreName } from './storage';

export const OFFLINE_DB_NAME = 'camp-offline';
const DB_NAME = OFFLINE_DB_NAME;
const DB_VERSION = 1;

export function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export class IndexedDbStorage implements OfflineStorage {
  private dbp: Promise<IDBDatabase> | null = null;

  constructor(private readonly name = DB_NAME) {}

  private db(): Promise<IDBDatabase> {
    this.dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(this.name, DB_VERSION);
      open.onupgradeneeded = () => {
        for (const s of STORE_NAMES) if (!open.result.objectStoreNames.contains(s)) open.result.createObjectStore(s);
      };
      open.onsuccess = () => {
        const db = open.result;
        // Өөр таб шинэ хувилбар нээвэл хаана (дахин нээгдэнэ)
        db.onversionchange = () => {
          db.close();
          this.dbp = null;
        };
        db.onclose = () => {
          this.dbp = null;
        };
        resolve(db);
      };
      open.onerror = () => {
        this.dbp = null;
        reject(open.error);
      };
    });
    return this.dbp;
  }

  private async run<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    let tx: IDBTransaction;
    try {
      tx = (await this.db()).transaction(store, mode);
    } catch {
      // Хөтөч сангаа хаасан (onclose / InvalidStateError) → нэг удаа дахин нээнэ
      this.dbp = null;
      tx = (await this.db()).transaction(store, mode);
    }
    const result = req(fn(tx.objectStore(store)));
    if (mode !== 'readwrite') return result;
    // readwrite: commit (oncomplete) хүртэл хүлээнэ; хүсэлтийн алдаа tx-ийг abort хийнэ → нэг л rejection
    result.catch(() => undefined);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
    return result;
  }

  async get<T>(store: StoreName, key: string) {
    return (await this.run(store, 'readonly', (s) => s.get(key))) as T | undefined;
  }
  async put<T>(store: StoreName, key: string, value: T) {
    await this.run(store, 'readwrite', (s) => s.put(value, key));
  }
  async delete(store: StoreName, key: string) {
    await this.run(store, 'readwrite', (s) => s.delete(key));
  }
  async getAll<T>(store: StoreName) {
    return (await this.run(store, 'readonly', (s) => s.getAll())) as T[];
  }
  async clear(store: StoreName) {
    await this.run(store, 'readwrite', (s) => s.clear());
  }
}
