/** GET /api/settings-ийг нэг удаа татаж кэшлэнэ (ээлж/өдрийн код, жолоочийн төрөл). `reloadSettings()` = тохиргоо зассаны дараа. */
import { useEffect, useSyncExternalStore } from 'react';

import type { SettingsResponse } from '@/domain/types/api';

import { api } from './client';
import { errorMessage } from './errors';

let cache: SettingsResponse | undefined;
let inflight: Promise<void> | null = null;
let lastError: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

export function reloadSettings(): Promise<void> {
  inflight = api('GET /api/settings')
    .then((s) => {
      cache = s;
      lastError = null;
    })
    .catch((e) => {
      lastError = errorMessage(e);
    })
    .finally(() => {
      inflight = null;
      emit();
    });
  return inflight;
}

export function useSettings(): { settings: SettingsResponse | undefined; error: string | null; reload: () => void } {
  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  };
  const settings = useSyncExternalStore(subscribe, () => cache, () => undefined);
  // алдаа ч store-ийн нэг хэсэг → хүсэлтийг өөр компонент илгээсэн байсан ч алдаа хүрнэ
  const error = useSyncExternalStore(subscribe, () => lastError, () => null);
  useEffect(() => {
    if (!cache && !inflight) void reloadSettings();
  }, []);
  return { settings, error, reload: () => void reloadSettings() };
}
