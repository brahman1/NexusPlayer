import { createKeyValueStore, type KeyValueStore } from '../platform/keyValue';
import type { SubscriptionStatus } from '../services/subscriptionStatus';

/** The last account answer of each Xtream source: dates and counts only, never credentials. */
let store: KeyValueStore | null = null;
const storage = () => store ??= createKeyValueStore('nexusplayer.subscriptions');
const listeners = new Set<() => void>();
let version = 0;
const changed = () => { version++; for (const listener of listeners) listener(); };

export const subscriptions = {
  get(playlistId: string): SubscriptionStatus | null {
    try {
      const value = JSON.parse(storage().getString(playlistId) ?? 'null') as SubscriptionStatus | null;
      return value && typeof value.state === 'string' && Number.isFinite(value.checkedAt) ? value : null;
    } catch { return null; }
  },
  set(playlistId: string, status: SubscriptionStatus) {
    storage().set(playlistId, JSON.stringify(status));
    changed();
  },
  remove(playlistId: string) {
    storage().remove(playlistId);
    changed();
  },
  /** Moves on each change, for useSyncExternalStore. */
  version: () => version,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
