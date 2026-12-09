import { describe, expect, it } from 'vitest';
import type { ApiRoute } from '../../../src/domain/types/api';
import type { Env } from '../index';
import { DEFAULT_MAX_BYTES, Router, maxBodyBytes } from './router';

const env = { DB: {} as D1Database } as Env;
const r = new Router().add([
  { route: 'GET /api/rooms/:room_no' as ApiRoute, handler: async (c) => ({ room: c.params.room_no }) },
  { route: 'POST /api/undo' as ApiRoute, handler: async (c) => ({ got: await c.body() }) },
]);
const post = (body: BodyInit | undefined, headers: Record<string, string> = { 'content-type': 'application/json' }, path = '/api/undo') =>
  r.handle(new Request(`https://camp.example${path}`, { method: 'POST', headers, body }), env);

describe('Router', () => {
  it('буруу %-кодчилол → 400 (500 биш)', async () => {
    const res = await r.handle(new Request('https://camp.example/api/rooms/%E0'), env);
    expect(res.status).toBe(400);
    expect(((await (await r.handle(new Request('https://camp.example/api/rooms/1%2F2'), env)).json()) as { room: string }).room).toBe('1/2');
  });

  it('body-той бол application/json шаардана → 415', async () => {
    expect((await post('{"a":1}', { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await post('{"a":1}', {})).status).toBe(415);
    expect((await post('{"a":1}', { 'content-type': 'application/json; charset=utf-8' })).status).toBe(200);
  });

  it('хэмжээ: байтаар (UTF-16 урт биш) + content-length → 413; импорт 8 MB', async () => {
    const n = Math.floor(DEFAULT_MAX_BYTES / 2); // 2 байтын тэмдэгт → байт > хязгаар, урт < хязгаар
    expect((await post(JSON.stringify({ s: 'ө'.repeat(n) }))).status).toBe(413);
    expect((await post('{}', { 'content-type': 'application/json', 'content-length': String(DEFAULT_MAX_BYTES + 1) })).status).toBe(413);
    expect(maxBodyBytes('/api/import/commit')).toBe(8_000_000);
    expect(maxBodyBytes('/api/sync')).toBe(DEFAULT_MAX_BYTES);
  });
});
