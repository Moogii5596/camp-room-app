/**
 * Нэвтрэлтийн төлөв (A01-2 гэрээ: `src/domain/types/auth.ts`). Cookie-г хөтөч хадгална; энд зөвхөн
 * `GET /api/auth/me`-ээр шалгаж, 401 ирвэл нэвтрэх дэлгэц рүү буцаана.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import type { LoginRequest } from '@/domain/types/auth';

import { clearOfflineData } from '@/offline/offline-client';
import { defaultIsOnline } from '@/offline/read-cache';

import { API_MOCK, api, onUnauthorized } from './client';
import { ApiError } from './errors';
import { performLogout } from './logout';

type AuthStatus = 'loading' | 'signed_in' | 'signed_out';

interface AuthState {
  status: AuthStatus;
  turnstileSiteKey: string | null;
  /** /api/auth/me-ийн алдаа (сүлжээ) — нэвтрэх дэлгэцэнд харуулна */
  error: string | null;
  login: (req: LoginRequest) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

// Офлайн (A08-2): өмнө нэвтэрсэн төхөөрөмж сүлжээгүй үед /api/auth/me шалгаж чадахгүй → кэшэлсэн датагаар ажиллуулна.
// Сүлжээ сэргэж 401 ирвэл `onUnauthorized` нэвтрэх дэлгэц рүү буцаана.
const SIGNED_IN_KEY = 'camp.signedIn';
function rememberSignedIn(v: boolean) {
  try {
    if (v) globalThis.localStorage?.setItem(SIGNED_IN_KEY, '1');
    else globalThis.localStorage?.removeItem(SIGNED_IN_KEY);
  } catch {}
}
function wasSignedIn(): boolean {
  try {
    return globalThis.localStorage?.getItem(SIGNED_IN_KEY) === '1';
  } catch {
    return false;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [turnstileSiteKey, setKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const me = await api('GET /api/auth/me');
      setKey(me.turnstile_site_key);
      rememberSignedIn(me.authenticated);
      setStatus(me.authenticated ? 'signed_in' : 'signed_out');
    } catch (e) {
      // Mock + Worker-гүй (`expo start --web`) үед /api/auth/* алга → нэвтэрсэн гэж үзнэ
      if (API_MOCK && e instanceof ApiError && (e.isNetwork || e.status === 404 || e.code === 'internal')) {
        setStatus('signed_in');
        return;
      }
      if (e instanceof ApiError && e.isNetwork && wasSignedIn()) {
        setStatus('signed_in');
        return;
      }
      setError(e instanceof ApiError && e.isNetwork ? 'Сүлжээнд холбогдсонгүй.' : 'Нэвтрэлтийг шалгаж чадсангүй.');
      setStatus('signed_out');
    }
  }, []);

  useEffect(() => {
    refresh();
    return onUnauthorized(() => {
      rememberSignedIn(false);
      setStatus('signed_out');
    });
  }, [refresh]);

  const login = useCallback(async (req: LoginRequest) => {
    await api('POST /api/auth/login', { body: req });
    rememberSignedIn(true);
    setStatus('signed_in');
  }, []);

  /**
   * Session-г серверт устгаж, төхөөрөмж дээрх офлайн өгөгдлийг (кэш, дараалал, зөрчил) цэвэрлэнэ.
   * Сүлжээгүй бол `LogoutOfflineError` — юу ч цэвэрлэхгүй, нэвтэрсэн хэвээр (cookie серверт хүчинтэй).
   */
  const logout = useCallback(async () => {
    await performLogout({ isOnline: defaultIsOnline, post: () => api('POST /api/auth/logout'), clear: () => clearOfflineData() });
    rememberSignedIn(false);
    setStatus('signed_out');
  }, []);

  const value = useMemo(() => ({ status, turnstileSiteKey, error, login, logout, refresh }), [status, turnstileSiteKey, error, login, logout, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth: AuthProvider алга');
  return v;
}
