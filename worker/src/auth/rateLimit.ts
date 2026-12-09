// Буруу оролдлогын хязгаар: нэг IP-с AUTH_FAILURE_WINDOW_S дотор AUTH_MAX_FAILURES → түр хаана.
// Оролдлогыг PBKDF2-оос ӨМНӨ бичиж (insert + тоолох нэг batch-д) тоолно → зэрэг илгээсэн хүсэлтүүд хязгаарыг
// давж чадахгүй (race). Амжилттай нэвтэрвэл тухайн IP-ийн мөрийг цэвэрлэнэ.
import { AUTH_FAILURE_WINDOW_S, AUTH_MAX_FAILURES } from '../../../src/domain/types/auth';

export interface AttemptStore {
  /** `sinceS`-ээс хойшхи оролдлогуудын хугацаа (unix s), өсөхөөр. */
  failures(ip: string, sinceS: number): Promise<number[]>;
  /** Оролдлогыг бичээд (хуучныг цэвэрлэж) `sinceS`-ээс хойшхи бүх оролдлогыг (энэ нь орсон) буцаана — атомаар. */
  record(ip: string, atS: number, sinceS: number): Promise<number[]>;
  clear(ip: string): Promise<void>;
}

/** Цонхонд AUTH_MAX_FAILURES-ээс цөөн үлдэх хүртэлх секунд (list өсөхөөр). */
const waitFor = (list: number[], nowS: number) => {
  const pivot = list[list.length - AUTH_MAX_FAILURES];
  return Math.max(1, pivot + AUTH_FAILURE_WINDOW_S - nowS);
};

/** Хаагдсан бол дахин оролдож болох хүртэлх секунд, эс бөгөөс 0 (урьдчилсан шалгалт; бичихгүй). */
export const lockedFor = async (store: AttemptStore, ip: string, nowS: number): Promise<number> => {
  const list = await store.failures(ip, nowS - AUTH_FAILURE_WINDOW_S);
  return list.length < AUTH_MAX_FAILURES ? 0 : waitFor(list, nowS);
};

/** Оролдлогыг бүртгэнэ. Энэ оролдлогыг оруулаад хязгаараас хэтэрвэл хүлээх секунд (>0), эс бөгөөс 0. */
export const recordAttempt = async (store: AttemptStore, ip: string, nowS: number): Promise<number> => {
  const list = await store.record(ip, nowS, nowS - AUTH_FAILURE_WINDOW_S);
  return list.length <= AUTH_MAX_FAILURES ? 0 : waitFor(list, nowS);
};

/** D1: `auth_attempts` (migration 0003). Бизнесийн өгөгдөл биш → change_log-д бичихгүй. */
export const d1AttemptStore = (db: D1Database): AttemptStore => ({
  async failures(ip, sinceS) {
    const r = await db
      .prepare('SELECT at FROM auth_attempts WHERE ip = ? AND at > ? ORDER BY at')
      .bind(ip, sinceS)
      .all<{ at: number }>();
    return r.results.map((x) => x.at);
  },
  async record(ip, atS, sinceS) {
    const out = await db.batch<{ at: number }>([
      db.prepare('DELETE FROM auth_attempts WHERE at <= ?').bind(sinceS),
      db.prepare('INSERT INTO auth_attempts (ip, at) VALUES (?, ?)').bind(ip, atS),
      db.prepare('SELECT at FROM auth_attempts WHERE ip = ? AND at > ? ORDER BY at').bind(ip, sinceS),
    ]);
    return out[2].results.map((x) => x.at);
  },
  async clear(ip) {
    await db.prepare('DELETE FROM auth_attempts WHERE ip = ?').bind(ip).run();
  },
});

export const memoryAttemptStore = (): AttemptStore => {
  const m = new Map<string, number[]>();
  return {
    async failures(ip, sinceS) {
      return (m.get(ip) ?? []).filter((t) => t > sinceS);
    },
    async record(ip, atS, sinceS) {
      const list = [...(m.get(ip) ?? []), atS].filter((t) => t > sinceS).sort((a, b) => a - b);
      m.set(ip, list);
      return [...list];
    },
    async clear(ip) {
      m.delete(ip);
    },
  };
};
