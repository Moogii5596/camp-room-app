// Буруу оролдлогын хязгаар: нэг IP-с AUTH_FAILURE_WINDOW_S дотор AUTH_MAX_FAILURES → түр хаана.
import { AUTH_FAILURE_WINDOW_S, AUTH_MAX_FAILURES } from '../../../src/domain/types/auth';

export interface AttemptStore {
  /** `sinceS`-ээс хойшхи буруу оролдлогуудын хугацаа (unix s), өсөхөөр. */
  failures(ip: string, sinceS: number): Promise<number[]>;
  recordFailure(ip: string, atS: number, pruneBeforeS: number): Promise<void>;
  clear(ip: string): Promise<void>;
}

/** Хаагдсан бол дахин оролдож болох хүртэлх секунд, эс бөгөөс 0. */
export const lockedFor = async (store: AttemptStore, ip: string, nowS: number): Promise<number> => {
  const list = await store.failures(ip, nowS - AUTH_FAILURE_WINDOW_S);
  if (list.length < AUTH_MAX_FAILURES) return 0;
  // Цонхонд AUTH_MAX_FAILURES-ээс цөөн үлдэх мөч = (сүүлээсээ MAX дахь оролдлого) + цонх
  const pivot = list[list.length - AUTH_MAX_FAILURES];
  return Math.max(1, pivot + AUTH_FAILURE_WINDOW_S - nowS);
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
  async recordFailure(ip, atS, pruneBeforeS) {
    await db.batch([
      db.prepare('INSERT INTO auth_attempts (ip, at) VALUES (?, ?)').bind(ip, atS),
      db.prepare('DELETE FROM auth_attempts WHERE at <= ?').bind(pruneBeforeS),
    ]);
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
    async recordFailure(ip, atS, pruneBeforeS) {
      m.set(ip, [...(m.get(ip) ?? []), atS].filter((t) => t > pruneBeforeS));
    },
    async clear(ip) {
      m.delete(ip);
    },
  };
};
