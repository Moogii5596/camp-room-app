/* Өрөө бүртгэл — Service Worker (A08-1).
 * Стратеги:
 *  - install: app shell-ийг (/, manifest, icons) урьдчилан кэшлэнэ.
 *  - /_expo/static/*, /assets/* (hash-тай файл): cache-first, runtime-д нэмнэ.
 *  - навигаци (HTML): network-first → сүлжээгүй бол кэшэлсэн хуудас, эсвэл "/" (SPA fallback).
 *  - /api/* болон GET биш хүсэлт: ХЭЗЭЭ Ч кэшлэхгүй (дата → IndexedDB, A08-2).
 *  - activate: хуучин хувилбарын кэшийг устгана.
 *  - message 'SKIP_WAITING': UI «Шинэчлэх» дарахад шинэ SW-г идэвхжүүлнэ.
 * Шинэ release-д SHELL-ийн агуулга өөрчлөгдвөл VERSION-ийг нэмэгдүүлнэ.
 */
const VERSION = 'v2';
const SHELL_CACHE = `shell-${VERSION}`;
const STATIC_CACHE = `static-${VERSION}`;
const PAGES_CACHE = `pages-${VERSION}`;
const KEEP = [SHELL_CACHE, STATIC_CACHE, PAGES_CACHE];

const SHELL_URLS = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/favicon.ico',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      // Нэг файл алга байсан ч суулгалт унахгүй (favicon г.м.)
      Promise.all(SHELL_URLS.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => {}))),
    ),
  );
  // Анх суулгахад шууд идэвхжинэ (хянах SW байхгүй). Шинэчлэлд UI-ийн SKIP_WAITING-ийг хүлээнэ.
  if (!self.registration.active) self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING' || (event.data && event.data.type === 'SKIP_WAITING')) {
    self.skipWaiting();
  }
});

const isHashedStatic = (url) => url.pathname.startsWith('/_expo/static/') || url.pathname.startsWith('/assets/');
const isShellFile = (url) => url.pathname.startsWith('/icons/') || url.pathname === '/manifest.webmanifest';

// cache-first: кэшэд байвал түүнийг, үгүй бол сүлжээнээс аваад хадгална
async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  // HTML (SPA fallback) хэзээ ч static/shell кэшэд орохгүй
  const isHtml = (res.headers.get('content-type') || '').toLowerCase().startsWith('text/html');
  if (res.ok && res.type === 'basic' && !isHtml) {
    const cache = await caches.open(cacheName);
    cache.put(request, res.clone());
  }
  return res;
}

// network-first навигаци: онлайн бол шинэ HTML (+кэш шинэчлэнэ), офлайн бол кэш → "/"
async function networkFirstPage(request) {
  try {
    const res = await fetch(request);
    if (res.ok && res.type === 'basic') {
      const cache = await caches.open(PAGES_CACHE);
      cache.put(request, res.clone());
    }
    return res;
  } catch (err) {
    // Эхлээд хамгийн сүүлд онлайнаар авсан хуудсууд, дараа нь install үеийн shell
    const pages = await caches.open(PAGES_CACHE);
    const shell = await caches.open(SHELL_CACHE);
    const cached =
      (await pages.match(request, { ignoreSearch: true })) ||
      (await pages.match('/')) ||
      (await shell.match('/'));
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return; // GET биш → кэшлэхгүй
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // API → хэзээ ч кэшлэхгүй

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstPage(request));
  } else if (isHashedStatic(url)) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
  } else if (isShellFile(url)) {
    event.respondWith(cacheFirst(request, SHELL_CACHE));
  }
  // бусад (sw.js, robots.txt г.м.) → хөтчийн ердийн зам
});
