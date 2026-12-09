// Turnstile siteverify. https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export type TurnstileVerifier = (token: string, ip: string | null) => Promise<boolean>;

export const createTurnstileVerifier =
  (secret: string, fetcher: typeof fetch = fetch): TurnstileVerifier =>
  async (token, ip) => {
    if (!token || token.length > 2048) return false;
    const form = new FormData();
    form.append('secret', secret);
    form.append('response', token);
    if (ip) form.append('remoteip', ip);
    try {
      const res = await fetcher(SITEVERIFY, { method: 'POST', body: form });
      if (!res.ok) return false;
      const data = (await res.json()) as { success?: boolean };
      return data.success === true;
    } catch {
      return false;
    }
  };
