// PWA суулгалтын платформ таних — цэвэр TS (DOM/React-аас хамаарахгүй, navigator-ийг inject хийнэ → тестлэгдэнэ).

/** Суулгах заавар сонгоход хэрэгтэй платформ. */
export type InstallPlatform =
  | 'ios-safari' // iPhone/iPad Safari → Хуваалцах → Add to Home Screen
  | 'ios-other' // iOS дээрх Chrome/Firefox/апп доторх хөтөч → Safari-д нээх
  | 'android-chrome' // Android Chrome → «Апп суулгах»
  | 'android-other' // Android бусад хөтөч (Samsung, Firefox, …)
  | 'desktop'; // компьютер (Chrome/Edge суулгах товч)

/** navigator-ийн хэрэгтэй хэсэг (тестэд объект өгнө). */
export interface NavigatorLike {
  userAgent: string;
  maxTouchPoints?: number;
  /** iOS Safari: нүүр дэлгэцээс нээсэн үед true */
  standalone?: boolean;
}

/** window-ийн хэрэгтэй хэсэг. */
export interface WindowLike {
  navigator: NavigatorLike;
  matchMedia?: (query: string) => { matches: boolean };
  document?: { referrer?: string };
}

const IOS_DEVICE = /iPhone|iPad|iPod/i;
// iOS дээрх Safari биш хөтчүүд ба апп доторх (in-app) хөтчүүд
const IOS_NON_SAFARI = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|YaBrowser|DuckDuckGo|GSA\/|FBAN|FBAV|Instagram|Line\/|MicroMessenger|Viber/i;
// Android дээрх Chrome биш (Chrome-ийн UA-тай ч гэсэн) хөтчүүд ба WebView
const ANDROID_NON_CHROME = /SamsungBrowser|EdgA|OPR\/|Opera|YaBrowser|UCBrowser|Firefox|MiuiBrowser|HuaweiBrowser|FBAN|FBAV|Instagram|Viber|; wv\)/i;

/** iPadOS 13+ нь "Macintosh" UA илгээдэг тул touch-оор ялгана. */
export function isIOS(nav: NavigatorLike): boolean {
  if (IOS_DEVICE.test(nav.userAgent)) return true;
  return /Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1;
}

export function isAndroid(nav: NavigatorLike): boolean {
  return /Android/i.test(nav.userAgent);
}

export function detectInstallPlatform(nav: NavigatorLike): InstallPlatform {
  const ua = nav.userAgent;
  if (isIOS(nav)) {
    return IOS_NON_SAFARI.test(ua) || !/Safari\//.test(ua) ? 'ios-other' : 'ios-safari';
  }
  if (isAndroid(nav)) {
    return /Chrome\//.test(ua) && !ANDROID_NON_CHROME.test(ua) ? 'android-chrome' : 'android-other';
  }
  return 'desktop';
}

/** Апп нүүр дэлгэцээс (суулгасан хэлбэрээр) нээгдсэн эсэх. */
export function isStandalone(win: WindowLike): boolean {
  if (win.navigator.standalone === true) return true; // iOS Safari
  const mm = win.matchMedia;
  if (mm) {
    for (const mode of ['standalone', 'fullscreen', 'minimal-ui']) {
      if (mm(`(display-mode: ${mode})`).matches) return true;
    }
  }
  return (win.document?.referrer ?? '').startsWith('android-app://'); // TWA
}

/** Ажиллаж буй орчны window (вэб биш эсвэл SSR үед null). */
export function currentWindow(): WindowLike | null {
  return typeof window !== 'undefined' && typeof navigator !== 'undefined' ? (window as unknown as WindowLike) : null;
}
