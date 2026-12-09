// A08-2: React hook — синкийн төлөв (online, pendingCount, conflicts, lastSyncAt, error, authRequired).
import { useSyncExternalStore } from 'react';

import { getSyncState, subscribeSync } from './offline-client';
import type { SyncState } from './sync-engine';

export function useSyncState(): SyncState {
  return useSyncExternalStore(subscribeSync, getSyncState, getSyncState);
}
