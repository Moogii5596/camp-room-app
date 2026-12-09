import { describe, expect, it } from 'vitest';

import { readBodyCapped } from './http';

/** content-length-гүй (chunked) body: `n` хэсэг, тус бүр `size` байт; хэдэн хэсэг уншигдсаныг тоолно. */
const chunked = (n: number, size: number) => {
  let pulled = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (pulled >= n) return c.close();
      pulled++;
      c.enqueue(new Uint8Array(size).fill(65));
    },
    cancel() {
      cancelled = true;
    },
  });
  const req = new Request('http://x/api', { method: 'POST', body, duplex: 'half' } as RequestInit);
  return { req, pulled: () => pulled, cancelled: () => cancelled };
};

describe('readBodyCapped', () => {
  it('хязгаар дотор → бүх байт (олон хэсгийг нэгтгэнэ)', async () => {
    const { req } = chunked(3, 100);
    const buf = await readBodyCapped(req, 300);
    expect(buf?.byteLength).toBe(300);
    expect(new TextDecoder().decode(buf!)).toBe('A'.repeat(300));
  });

  it('хэтэрмэгц null + stream цуцлагдана (үлдсэнийг уншихгүй)', async () => {
    const s = chunked(1000, 1024);
    expect(await readBodyCapped(s.req, 4096)).toBeNull();
    expect(s.pulled()).toBeLessThan(10);
    expect(s.cancelled()).toBe(true);
  });

  it('body алга → хоосон; энгийн string body; байтаар тоолно (UTF-16 биш)', async () => {
    expect((await readBodyCapped(new Request('http://x/', { method: 'POST' }), 10))?.byteLength).toBe(0);
    const ok = await readBodyCapped(new Request('http://x/', { method: 'POST', body: '{"a":1}' }), 10);
    expect(new TextDecoder().decode(ok!)).toBe('{"a":1}');
    expect(await readBodyCapped(new Request('http://x/', { method: 'POST', body: 'өөөөөө' }), 10)).toBeNull();
  });
});
