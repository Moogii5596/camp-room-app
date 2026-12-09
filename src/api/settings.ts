/** GET /api/settings-ийг нэг удаа татаж кэшлэнэ (ээлж/өдрийн код, жолоочийн төрөл). `reloadSettings()` = тохиргоо зассаны дараа. */
import { useEffect, useState, useSyncExternalStore } from 'react';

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
  const settings = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => cache,
    () => undefined,
  );
  const [, force] = useState(0);
  useEffect(() => {
    if (!cache && !inflight) reloadSettings().then(() => force((x) => x + 1));
  }, []);
  return { settings, error: lastError, reload: () => void reloadSettings() };
}
