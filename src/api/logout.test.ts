import { describe, expect, it, vi } from 'vitest';

import { ApiError } from './errors';
import { LOGOUT_OFFLINE_MESSAGE, LogoutOfflineError, performLogout } from './logout';

const deps = (over: Partial<Parameters<typeof performLogout>[0]> = {}) => ({
  isOnline: () => true,
  post: vi.fn(async () => ({ ok: true })),
  clear: vi.fn(async () => undefined),
  ...over,
});

describe('performLogout (A09-3b)', () => {
  it('онлайн + амжилттай → POST, дараа нь офлайн өгөгдөл цэвэрлэнэ', async () => {
    const d = deps();
    await performLogout(d);
    expect(d.post).toHaveBeenCalledOnce();
    expect(d.clear).toHaveBeenCalledOnce();
  });

  it('сүлжээгүй → POST илгээхгүй, цэвэрлэхгүй, LogoutOfflineError (монгол мессеж)', async () => {
    const d = deps({ isOnline: () => false });
    await expect(performLogout(d)).rejects.toThrow(LOGOUT_OFFLINE_MESSAGE);
    expect(d.post).not.toHaveBeenCalled();
    expect(d.clear).not.toHaveBeenCalled();
  });

  it('POST сүлжээний алдаа → LogoutOfflineError, цэвэрлэхгүй', async () => {
    const d = deps({ post: vi.fn(async () => Promise.reject(new ApiError(0, 'network', 'x'))) });
    await expect(performLogout(d)).rejects.toBeInstanceOf(LogoutOfflineError);
    expect(d.clear).not.toHaveBeenCalled();
  });

  it('401 (session аль хэдийн хүчингүй) → цэвэрлэж гарна; 500 → алдаа, цэвэрлэхгүй', async () => {
    const d1 = deps({ post: vi.fn(async () => Promise.reject(new ApiError(401, 'unauthorized', 'x'))) });
    await performLogout(d1);
    expect(d1.clear).toHaveBeenCalledOnce();
    const d2 = deps({ post: vi.fn(async () => Promise.reject(new ApiError(500, 'internal', 'x'))) });
    await expect(performLogout(d2)).rejects.toMatchObject({ status: 500 });
    expect(d2.clear).not.toHaveBeenCalled();
  });

  it('цэвэрлэгээ унасан ч гаралт амжилттай', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await performLogout(deps({ clear: async () => Promise.reject(new Error('idb')) }));
    warn.mockRestore();
  });
});
