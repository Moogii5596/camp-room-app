import { describe, expect, it } from 'vitest';

import { detectInstallPlatform, isIOS, isStandalone, type WindowLike } from './platform';

const UA = {
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  iphoneFacebook:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.0]',
  ipadOs:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  androidSamsung:
    'Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  androidWebView:
    'Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
  windowsChrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

describe('detectInstallPlatform', () => {
  it('iOS Safari', () => {
    expect(detectInstallPlatform({ userAgent: UA.iphoneSafari })).toBe('ios-safari');
  });
  it('iOS бусад хөтөч ба апп доторх хөтөч → Safari-д нээх', () => {
    expect(detectInstallPlatform({ userAgent: UA.iphoneChrome })).toBe('ios-other');
    expect(detectInstallPlatform({ userAgent: UA.iphoneFacebook })).toBe('ios-other');
  });
  it('iPadOS (Macintosh UA + touch) → iOS Safari, touch-гүй Mac → desktop', () => {
    expect(isIOS({ userAgent: UA.ipadOs, maxTouchPoints: 5 })).toBe(true);
    expect(detectInstallPlatform({ userAgent: UA.ipadOs, maxTouchPoints: 5 })).toBe('ios-safari');
    expect(detectInstallPlatform({ userAgent: UA.ipadOs, maxTouchPoints: 0 })).toBe('desktop');
  });
  it('Android Chrome', () => {
    expect(detectInstallPlatform({ userAgent: UA.androidChrome })).toBe('android-chrome');
  });
  it('Android Samsung / WebView / Firefox → android-other', () => {
    expect(detectInstallPlatform({ userAgent: UA.androidSamsung })).toBe('android-other');
    expect(detectInstallPlatform({ userAgent: UA.androidWebView })).toBe('android-other');
    expect(detectInstallPlatform({ userAgent: UA.androidFirefox })).toBe('android-other');
  });
  it('Windows Chrome → desktop', () => {
    expect(detectInstallPlatform({ userAgent: UA.windowsChrome })).toBe('desktop');
  });
});

describe('isStandalone', () => {
  const win = (over: Partial<WindowLike> & { modes?: string[] } = {}): WindowLike => ({
    navigator: { userAgent: UA.androidChrome, ...over.navigator },
    matchMedia: (q) => ({ matches: (over.modes ?? []).some((m) => q === `(display-mode: ${m})`) }),
    document: over.document,
  });

  it('хөтөч дотор → false', () => {
    expect(isStandalone(win())).toBe(false);
    expect(isStandalone(win({ modes: ['browser'] }))).toBe(false);
  });
  it('display-mode: standalone → true', () => {
    expect(isStandalone(win({ modes: ['standalone'] }))).toBe(true);
  });
  it('iOS navigator.standalone → true', () => {
    expect(isStandalone(win({ navigator: { userAgent: UA.iphoneSafari, standalone: true } }))).toBe(true);
  });
  it('TWA referrer → true', () => {
    expect(isStandalone(win({ document: { referrer: 'android-app://com.example/' } }))).toBe(true);
  });
  it('matchMedia байхгүй орчин → false', () => {
    expect(isStandalone({ navigator: { userAgent: UA.iphoneSafari } })).toBe(false);
  });
});
