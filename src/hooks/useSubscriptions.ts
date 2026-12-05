import { useSyncExternalStore } from 'react';
import { subscriptions } from '../storage/subscriptions';

/** Re-renders when an account answer is stored; read the statuses with `subscriptions.get`. */
export function useSubscriptionsVersion() {
  return useSyncExternalStore(subscriptions.subscribe, subscriptions.version);
}
