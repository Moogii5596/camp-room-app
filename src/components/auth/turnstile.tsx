/**
 * Cloudflare Turnstile widget (вэб). Script-ийг нэг удаа ачаалж, `token`-ийг onToken-оор өгнө.
 * Native дээр (PRD: утасны апп хамрахгүй) юу ч зурахгүй.
 */
import { useEffect, useId } from 'react';
import { Platform, View } from 'react-native';

declare global {
  interface Window {
    turnstile?: {
      render: (el: string | HTMLElement, opts: Record<string, unknown>) => string;
      reset: (id?: string) => void;
      remove: (id?: string) => void;
    };
  }
}

const SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error('Turnstile ачаалсангүй'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export function Turnstile({ siteKey, onToken, onError, resetKey }: { siteKey: string; onToken: (t: string | null) => void; onError?: (msg: string) => void; resetKey?: number }) {
  const id = `ts-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let widget: string | undefined;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !window.turnstile) return;
        widget = window.turnstile.render(`#${id}`, {
          sitekey: siteKey,
          action: 'login', // сервер siteverify-ийн action-тай тулгана (worker/src/auth/turnstile.ts)
          callback: (t: string) => onToken(t),
          'expired-callback': () => onToken(null),
          'error-callback': () => {
            onToken(null);
            onError?.('Робот шалгалт ачаалсангүй.');
          },
          language: 'auto',
        });
      })
      .catch(() => onError?.('Робот шалгалт ачаалсангүй. Сүлжээгээ шалгана уу.'));
    return () => {
      cancelled = true;
      if (widget) window.turnstile?.remove(widget);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteKey, id, resetKey]);
  if (Platform.OS !== 'web') return null;
  return <View nativeID={id} style={{ minHeight: 65 }} />;
}
