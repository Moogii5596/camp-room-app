// Service Worker бүртгэл ба шинэчлэлийн мэдэгдэл.
// /sw.js-ийг +html.tsx дахь inline script аль хэдийн бүртгэдэг (JS bundle ачааллахаас өмнө, _layout-ыг хөндөхгүй).
// Энд тэр бүртгэлийг дахин ашиглаж (байхгүй бол бүртгэж), шинэ хувилбар хүлээж байгааг UI-д мэдэгдэнэ.

export const SW_URL = '/sw.js';

export interface RegisterOptions {
  /** Шинэ хувилбар суусан, идэвхжихийг хүлээж байна → UI «Шинэчлэх» санал болгоно (applyUpdate). */
  onUpdateAvailable?: (registration: ServiceWorkerRegistration) => void;
  /** Анх удаа кэшлэгдэж, офлайн ажиллах боломжтой болсон. */
  onOfflineReady?: () => void;
}

const swContainer = (): ServiceWorkerContainer | null =>
  typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : null;

/** Вэб + SW дэмждэг хөтөчид л ажиллана; бусад үед null буцаана. */
export async function registerServiceWorker(opts: RegisterOptions = {}): Promise<ServiceWorkerRegistration | null> {
  const sw = swContainer();
  if (!sw) return null;
  // Dev (metro, localhost:8081) дээр SW кэш HMR-д саад болно → зөвхөн production build-д.
  if (typeof __DEV__ !== 'undefined' && __DEV__) return null;

  let reg: ServiceWorkerRegistration | undefined;
  try {
    reg = (await sw.getRegistration('/')) ?? (await sw.register(SW_URL, { scope: '/' }));
  } catch {
    return null; // http (localhost биш), хувийн горим г.м.
  }

  const hadController = !!sw.controller;
  const watch = (worker: ServiceWorker | null) => {
    if (!worker) return;
    const check = () => {
      if (worker.state !== 'installed') return;
      if (hadController || sw.controller) opts.onUpdateAvailable?.(reg!);
      else opts.onOfflineReady?.();
    };
    check();
    worker.addEventListener('statechange', check);
  };

  if (reg.waiting && sw.controller) opts.onUpdateAvailable?.(reg);
  watch(reg.installing);
  reg.addEventListener('updatefound', () => watch(reg!.installing));
  return reg;
}

/** Хүлээж буй шинэ SW-г идэвхжүүлж, хуудсыг нэг удаа дахин ачаална. */
export function applyUpdate(registration: ServiceWorkerRegistration): void {
  const sw = swContainer();
  const waiting = registration.waiting;
  if (!sw || !waiting) return;
  let reloaded = false;
  sw.addEventListener('controllerchange', () => {
    if (reloaded) return;
    reloaded = true;
    window.location.reload();
  });
  waiting.postMessage({ type: 'SKIP_WAITING' });
}

/** Шинэ хувилбар серверт гарсан эсэхийг шалгана (жишээ нь апп дахин нээгдэхэд). */
export async function checkForUpdate(): Promise<void> {
  const reg = await swContainer()?.getRegistration('/');
  await reg?.update().catch(() => {});
}

/** Inline бүртгэлийн script (+html.tsx). Bundle-аас хамааралгүй, хамгийн эрт ажиллана. */
export const SW_INLINE_SCRIPT = `if('serviceWorker' in navigator&&!/^(localhost|127\\.0\\.0\\.1):8081$/.test(location.host)){window.addEventListener('load',function(){navigator.serviceWorker.register('${SW_URL}',{scope:'/'}).catch(function(e){console.warn('SW бүртгэл амжилтгүй',e)})})}`;
