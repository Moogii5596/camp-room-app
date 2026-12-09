// Энгийн router: `'METHOD /api/зам/:param'` → handler. `dispatch` нь /api/sync-д дотоод дуудлагад ч ашиглагдана.
import type { ApiRoute } from '../../../src/domain/types/api';
import type { Env } from '../index';
import { errorResponse, invalid, json, readBodyCapped } from './http';

export interface Ctx {
  env: Env;
  db: D1Database;
  params: Record<string, string>;
  query: URLSearchParams;
  /** JSON body (POST/PUT/PATCH); буруу бол 400 */
  body: <T = Record<string, unknown>>() => Promise<T>;
}

/** Handler объект буцаавал 200 JSON; Response буцаавал тэр чигт нь. */
export type Handler = (ctx: Ctx) => Promise<unknown>;

export interface RouteDef {
  route: ApiRoute;
  handler: Handler;
}

interface Compiled {
  method: string;
  re: RegExp;
  keys: string[];
  handler: Handler;
  /** Статик зам (`/api/rooms/suggest`) параметртэйгээс (`/api/rooms/:room_no`) түрүүлнэ */
  staticScore: number;
}

export class Router {
  private readonly routes: Compiled[] = [];

  add(defs: readonly RouteDef[]): this {
    for (const { route, handler } of defs) {
      const [method, path] = route.split(' ');
      const keys: string[] = [];
      const re = new RegExp(
        '^' + path.replace(/:([a-z_]+)/g, (_, k: string) => (keys.push(k), '([^/]+)')) + '/?$',
      );
      if (this.routes.some((r) => r.method === method && r.re.source === re.source)) throw new Error(`Давхар зам: ${route}`);
      this.routes.push({ method, re, keys, handler, staticScore: path.split('/').filter((s) => !s.startsWith(':')).length });
    }
    this.routes.sort((a, b) => b.staticScore - a.staticScore);
    return this;
  }

  private match(method: string, pathname: string) {
    let pathHit = false;
    for (const r of this.routes) {
      const m = r.re.exec(pathname);
      if (!m) continue;
      pathHit = true;
      if (r.method !== method) continue;
      const params: Record<string, string> = {};
      try {
        r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      } catch {
        return { r: null, params: {}, pathHit, badPath: true }; // `%E0` г.м. буруу кодчилол
      }
      return { r, params, pathHit, badPath: false };
    }
    return { r: null, params: {}, pathHit, badPath: false };
  }

  /** Дотоод дуудлага (sync): body-г шууд өгнө. */
  async dispatch(env: Env, method: string, pathname: string, query: URLSearchParams, readBody: () => Promise<unknown>): Promise<Response> {
    const { r, params, pathHit, badPath } = this.match(method, pathname);
    if (badPath) return json({ error: { code: 'validation', message: 'Замын кодчилол буруу.' } }, 400);
    if (!r) {
      return json({ error: { code: 'not_found', message: pathHit ? 'Энэ аргаар дуудах боломжгүй.' : 'Олдсонгүй.' } }, pathHit ? 405 : 404);
    }
    let cached: unknown;
    let read = false;
    const ctx: Ctx = {
      env,
      db: env.DB,
      params,
      query,
      body: async <T,>() => {
        if (!read) {
          read = true;
          cached = await readBody();
        }
        if (!cached || typeof cached !== 'object' || Array.isArray(cached)) throw invalid('JSON объект body шаардлагатай.');
        return cached as T;
      },
    };
    try {
      const out = await r.handler(ctx);
      return out instanceof Response ? out : json(out);
    } catch (e) {
      return errorResponse(e);
    }
  }

  async handle(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const max = maxBodyBytes(url.pathname);
    const tooLarge = () => json({ error: { code: 'validation', message: 'Хүсэлт хэт том.' } }, 413);
    // Хэмжээ: эхлээд content-length (уншихаас өмнө), дараа нь бодит байт (UTF-16 урт биш)
    if (Number(request.headers.get('content-length') ?? 0) > max) return tooLarge();
    let text = '';
    if (request.body) {
      const buf = await readBodyCapped(request, max);
      if (!buf) return tooLarge();
      if (buf.byteLength > 0 && !(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
        return json({ error: { code: 'validation', message: 'Хүсэлт JSON (content-type: application/json) байх ёстой.' } }, 415);
      }
      text = new TextDecoder().decode(buf);
    }
    return this.dispatch(env, request.method, url.pathname, url.searchParams, async () => {
      try {
        return text ? JSON.parse(text) : undefined;
      } catch {
        throw invalid('JSON буруу.');
      }
    });
  }
}

/** Body-ийн дээд хэмжээ (байт): импорт (Excel-ийн JSON) 8 MB, бусад 256 KB. */
export const IMPORT_MAX_BYTES = 8_000_000;
export const DEFAULT_MAX_BYTES = 256 * 1024;
export function maxBodyBytes(pathname: string): number {
  return pathname.startsWith('/api/import/') ? IMPORT_MAX_BYTES : DEFAULT_MAX_BYTES;
}
