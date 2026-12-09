import { useSyncExternalStore } from 'react';
import { createKeyValueStore, type KeyValueStore } from '../platform/keyValue';

/**
 * Films and series of an Xtream source, decided by the viewer after the channels:
 * - `ask`: not decided yet (the question waits on « C'est prêt » or in Films & Séries);
 * - `now`: to load, or loading: an app closed meanwhile goes on at the next start;
 * - `tonight`: to load from 3 a.m. (local time) after the choice, or at the first start after it;
 * - `off`: only live TV (a reminder comes back once, a week later);
 * - `loaded`: in the catalog.
 * A source without a plan (imported before this choice existed) has its films and series: `loaded`.
 */
export type MediaChoice = 'ask' | 'now' | 'tonight' | 'off' | 'loaded';
export type MediaPlan = { choice: MediaChoice; decidedAt: number; remindedAt: number | null };

const PREFIX = 'media.';
let storage: KeyValueStore | null = null;
const store = () => (storage ??= createKeyValueStore('nexusplayer.media'));
const listeners = new Set<() => void>();
let version = 0;
const notify = () => { version++; listeners.forEach((listener) => listener()); };

function read(playlistId: string): MediaPlan | null {
  const text = store().getString(PREFIX + playlistId);
  if (!text) return null;
  try {
    const plan = JSON.parse(text) as Partial<MediaPlan>;
    return plan.choice ? { choice: plan.choice, decidedAt: Number(plan.decidedAt) || 0, remindedAt: plan.remindedAt ?? null } : null;
  } catch { return null; }
}

export const mediaPlan = {
  get: read,
  /** The choice for a source; `loaded` for a source imported before the question existed. */
  choice: (playlistId: string): MediaChoice => read(playlistId)?.choice ?? 'loaded',
  set(playlistId: string, choice: MediaChoice, now = Date.now()) {
    const previous = read(playlistId);
    store().set(PREFIX + playlistId, JSON.stringify({ choice, decidedAt: previous?.choice === choice ? previous.decidedAt : now, remindedAt: previous?.remindedAt ?? null }));
    notify();
  },
  /** The weekly reminder was shown: it does not come back. */
  reminded(playlistId: string, now = Date.now()) {
    const plan = read(playlistId);
    if (!plan) return;
    store().set(PREFIX + playlistId, JSON.stringify({ ...plan, remindedAt: now }));
    notify();
  },
  remove(playlistId: string) { store().remove(PREFIX + playlistId); notify(); },
  subscribe(listener: () => void) { listeners.add(listener); return () => void listeners.delete(listener); },
  version: () => version,
};

/** Re-renders when any source's plan changes. */
export function useMediaPlans() {
  return useSyncExternalStore(mediaPlan.subscribe, mediaPlan.version, mediaPlan.version);
}
