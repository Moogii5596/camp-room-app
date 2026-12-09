import { describe, expect, it, vi } from 'vitest';

import { cacheKey, isCacheablePath, OfflineCacheMissError, ReadCache } from './read-cache';
import { MemoryStorage } from './storage';
import { OfflineHttpError } from './transport';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('ReadCache', () => {
  it('сүлжээ эхэлж кэшлэнэ, сүлжээний алдаанд кэшээс (stale, cachedAt)', async () => {
    let online = true;
    const storage = new MemoryStorage();
    const t = new Date('2026-12-09T02:00:00.000Z');
    const cache = new ReadCache({ storage, isOnline: () => online, now: () => t });
    const fetchImpl = vi.fn(async () => json(200, { rooms: [1, 2] }));
    const a = await cache.fetchJson('/api/rooms?date=2026-12-09&shift_code=A', { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(a).toEqual({ data: { rooms: [1, 2] }, stale: false, cachedAt: t.toISOString(), pending: false });

    const failing = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    // query-ийн дараалал өөр ч ижил түлхүүр
    const b = await cache.fetchJson('/api/rooms?shift_code=A&date=2026-12-09', { fetchImpl: failing as unknown as typeof fetch });
    expect(b).toMatchObject({ data: { rooms: [1, 2] }, stale: true, cachedAt: t.toISOString() });

    online = false;
    const c = await cache.fetchJson('/api/rooms?date=2026-12-09&shift_code=A', { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(c.stale).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1); // офлайнд сүлжээ оролдохгүй
  });

  it('5xx → кэш; 401/4xx → алдаа дамжина; кэшгүй офлайн → OfflineCacheMissError', async () => {
    const cache = new ReadCache({ storage: new MemoryStorage(), isOnline: () => true });
    await cache.put('/api/settings', { a: 1 });
    await expect(cache.call('/api/settings', async () => Promise.reject(new OfflineHttpError(503, 'internal', 'x')))).resolves.toMatchObject({ stale: true });
    await expect(cache.call('/api/settings', async () => Promise.reject(new OfflineHttpError(401, 'unauthorized', 'x')))).rejects.toMatchObject({ status: 401 });
    await expect(cache.call('/api/employees/9', async () => Promise.reject(new OfflineHttpError(0, 'network', 'x')))).rejects.toBeInstanceOf(OfflineCacheMissError);
  });

  it('нэвтрэлтийн зам кэшлэгдэхгүй', async () => {
    const storage = new MemoryStorage();
    const cache = new ReadCache({ storage, isOnline: () => true });
    await cache.call('/api/auth/me', async () => ({ user: 'x' }));
    expect(await storage.getAll('cache')).toHaveLength(0);
    expect(isCacheablePath('/api/auth/login')).toBe(false);
    expect(isCacheablePath('/api/sync')).toBe(false);
    expect(isCacheablePath('/api/import/dry-run')).toBe(false);
    expect(isCacheablePath('/api/shift-day?date=2026-12-09')).toBe(true);
    expect(cacheKey('/api/x?b=2&a=1')).toBe('/api/x?a=1&b=2');
  });
});
