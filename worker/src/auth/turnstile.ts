// Turnstile siteverify. https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Widget-ийн `action` (src/components/auth/turnstile.tsx) — siteverify хариутай тулгана. */
export const TURNSTILE_ACTION = 'login';

/** Cloudflare-ийн тест secret (1x… үргэлж давна, 2x… үргэлж унана, 3x… токен ашиглагдсан). Prod-д ✖. */
export const isTestTurnstileSecret = (secret: string) => /^[123]x0000/.test(secret);

export interface TurnstileExpect {
  /** Хүсэлтийн host (`new URL(request.url).hostname`) */
  hostname: string;
}

export type TurnstileVerifier = (token: string, ip: string | null, expect: TurnstileExpect) => Promise<boolean>;

interface SiteverifyResult {
  success?: boolean;
  hostname?: string;
  action?: string;
}

export const createTurnstileVerifier =
  (secret: string, fetcher: typeof fetch = fetch): TurnstileVerifier =>
  async (token, ip, expect) => {
    if (!token || token.length > 2048) return false;
    const form = new FormData();
    form.append('secret', secret);
    form.append('response', token);
    if (ip) form.append('remoteip', ip);
    try {
      const res = await fetcher(SITEVERIFY, { method: 'POST', body: form });
      if (!res.ok) return false;
      const data = (await res.json()) as SiteverifyResult;
      if (data.success !== true) return false;
      // Тест түлхүүр hostname='example.com', action-гүй хариу өгнө → зөвхөн бодит secret-д шалгана
      if (isTestTurnstileSecret(secret)) return true;
      return data.hostname === expect.hostname && data.action === TURNSTILE_ACTION;
    } catch {
      return false;
    }
  };
