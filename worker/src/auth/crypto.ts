// WebCrypto туслахууд — Worker ба Node (тест) хоёуланд ажиллана.
const enc = new TextEncoder();

export const b64urlEncode = (bytes: ArrayBuffer | Uint8Array): string => {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const b64urlDecode = (s: string): Uint8Array => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
};

/** Тогтмол хугацааны харьцуулалт. */
export const timingSafeEqual = (a: Uint8Array, b: Uint8Array): boolean => {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
};

/** Cloudflare Workers-ийн PBKDF2 дээд хязгаар. */
export const PBKDF2_MAX_ITERATIONS = 100_000;

export const pbkdf2 = async (secret: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> => {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
};

/** Нэр + нууц үгийг нэг мөр болгоно (нэрийг ч secret-д hash-аар л хадгална, PRD §4.1). */
export const credentialMaterial = (username: string, password: string) =>
  `${username.trim().toLowerCase()}\u0000${password}`;

/** `pbkdf2-sha256$<iter>$<salt b64url>$<hash b64url>` */
export const hashCredentials = async (username: string, password: string, iterations = PBKDF2_MAX_ITERATIONS) => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(credentialMaterial(username, password), salt, iterations);
  return `pbkdf2-sha256$${iterations}$${b64urlEncode(salt)}$${b64urlEncode(hash)}`;
};

export const verifyCredentials = async (stored: string, username: string, password: string): Promise<boolean> => {
  const parts = stored.trim().split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > PBKDF2_MAX_ITERATIONS) return false;
  const got = await pbkdf2(credentialMaterial(username, password), b64urlDecode(parts[2]), iterations);
  return timingSafeEqual(got, b64urlDecode(parts[3]));
};

export const hmacSha256 = async (secret: string, data: string): Promise<Uint8Array> => {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
};
