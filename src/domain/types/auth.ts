/**
 * Нэвтрэлтийн гэрээ (A01-2). `api.ts`-ийн `ApiRoutes`-аас тусдаа (PLAN «Техник шийдвэр» 2026-11-18).
 *
 * - Нэвтэрсэн бол 30 хоногийн HttpOnly, Secure, SameSite=Lax cookie (`camp_session`). Клиент cookie-г
 *   уншихгүй; `credentials: 'same-origin'` хангалттай (апп ба API нэг домэйн).
 * - `/api/auth/*`, `/api/health`-ээс бусад `/api/*` cookie шаардана, эс бөгөөс 401 `unauthorized`.
 * - Бичдэг хүсэлт (POST/PUT/PATCH/DELETE): `Sec-Fetch-Site` ≠ same-origin, `Origin` өөр домэйн, эсвэл хоёулаа
 *   алга бол 403 `forbidden_origin` (Node скрипт `Origin: <BASE>` илгээнэ). Body-той бол `content-type: application/json`.
 * - Logout серверийн session мөрийг устгана (cookie дахин ашиглахад 401). Secure горимд cookie = `__Host-camp_session`.
 * - Буруу оролдлого: нэг IP-с 10 минутад 5 → 429 `rate_limited` + `Retry-After` (секунд).
 */

/** `POST /api/auth/login` */
export interface LoginRequest {
  username: string;
  password: string;
  /** Turnstile widget-ийн хариу (`cf-turnstile-response`). */
  turnstile_token: string;
}
export interface LoginResponse {
  ok: true;
  /** Cookie дуусах хугацаа, ISO UTC. */
  expires_at: string;
}

/** `GET /api/auth/me` — cookie-гүй ч 200 буцаана (нэвтрэх хуудас эхлэхдээ дуудна). */
export interface MeResponse {
  authenticated: boolean;
  /** Нэвтэрсэн үед л. */
  expires_at?: string;
  /** Нэвтрэх хуудсанд Turnstile widget зурахад. Тохируулаагүй бол null. */
  turnstile_site_key: string | null;
}

/** `POST /api/auth/logout` — session-г (D1) устгаж cookie-г цэвэрлэнэ. */
export interface LogoutResponse {
  ok: true;
}

/** Нэвтрэлтийн алдааны код (`ApiErrorBody.error.code`-ийн нэмэлт). */
export type AuthErrorCode =
  | 'unauthorized' // 401: cookie алга/хүчингүй
  | 'invalid_credentials' // 401: нэр/нууц үг буруу
  | 'turnstile_failed' // 403: робот шалгалт амжилтгүй
  | 'forbidden_origin' // 403: өөр домэйноос бичих хүсэлт
  | 'rate_limited' // 429: олон буруу оролдлого
  | 'validation' // 400
  | 'too_large' // 413: body хэт том
  | 'unsupported_media_type' // 415: JSON биш body
  | 'internal'; // 500: secret тохируулаагүй г.м.

export interface AuthErrorBody {
  error: { code: AuthErrorCode; message: string; details?: { retry_after_s?: number } };
}

export interface AuthRoutes {
  'POST /api/auth/login': { body: LoginRequest; res: LoginResponse };
  'POST /api/auth/logout': { res: LogoutResponse };
  'GET /api/auth/me': { res: MeResponse };
}

/** Тогтмол утгууд (UI-д мэдээлэл харуулахад). */
export const AUTH_SESSION_DAYS = 30;
export const AUTH_MAX_FAILURES = 5;
export const AUTH_FAILURE_WINDOW_S = 600;
