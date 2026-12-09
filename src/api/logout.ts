// Гарах урсгал (цэвэр логик, тестлэгдэнэ): серверийн session устсан үед л төхөөрөмжийн өгөгдлийг цэвэрлэнэ.
import { ApiError } from './errors';

export const LOGOUT_OFFLINE_MESSAGE = 'Сүлжээгүй үед гарах боломжгүй. Сүлжээнд холбогдоод дахин оролдоно уу.';

/** Сүлжээгүй / сүлжээний алдаа → гарсангүй (session, cookie хүчинтэй хэвээр). UI энэ message-г харуулна. */
export class LogoutOfflineError extends ApiError {
  constructor() {
    super(0, 'network', LOGOUT_OFFLINE_MESSAGE);
    this.name = 'LogoutOfflineError';
  }
}

export interface LogoutDeps {
  isOnline: () => boolean;
  /** POST /api/auth/logout */
  post: () => Promise<unknown>;
  /** Офлайн өгөгдөл цэвэрлэх (алдаа нь гаралтыг зогсоохгүй) */
  clear: () => Promise<void>;
}

/**
 * Амжилттай (эсвэл 401 — session аль хэдийн хүчингүй) → офлайн өгөгдөл цэвэрлэж буцна (дуудагч signed_out болгоно).
 * Сүлжээгүй / сүлжээний алдаа → `LogoutOfflineError`; бусад алдаа → тэр чигээр нь (юу ч цэвэрлэхгүй).
 */
export async function performLogout(deps: LogoutDeps): Promise<void> {
  if (!deps.isOnline()) throw new LogoutOfflineError();
  try {
    await deps.post();
  } catch (e) {
    if (e instanceof ApiError && e.isNetwork) throw new LogoutOfflineError();
    if (!(e instanceof ApiError && e.status === 401)) throw e;
  }
  await deps.clear().catch((e) => console.warn('Офлайн өгөгдөл цэвэрлэж чадсангүй', e));
}
