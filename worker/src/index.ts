import { router } from './api';
import { type AuthEnv, ROBOTS_TXT, guardApi, handleAuthRoute, withSecurityHeaders } from './auth';

export interface Env extends AuthEnv {
  DB: D1Database;
  ASSETS: Fetcher;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const route = async (request: Request, env: Env): Promise<Response> => {
  const { pathname } = new URL(request.url);

  if (pathname === '/robots.txt') {
    return new Response(ROBOTS_TXT, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  if (pathname.startsWith('/api/')) {
    const denied = await guardApi(request, env);
    if (denied) return denied;
    const auth = await handleAuthRoute(request, env);
    if (auth) return auth;
    if (pathname === '/api/health') return json({ ok: true, time: new Date().toISOString() });
    return router.handle(request, env);
  }
  const res = await env.ASSETS.fetch(request); // static (expo export --platform web)
  // Hash-тай static файл алга → SPA fallback (index.html)-ийг JS/asset болгож буцаахгүй (SW кэшлэхээс сэргийлнэ)
  if (
    (pathname.startsWith('/_expo/static/') || pathname.startsWith('/assets/')) &&
    (res.headers.get('content-type') ?? '').toLowerCase().startsWith('text/html')
  ) {
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  return res;
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return withSecurityHeaders(await route(request, env), request);
  },
} satisfies ExportedHandler<Env>;
