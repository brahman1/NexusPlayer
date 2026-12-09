import { useSyncExternalStore } from 'react';
import { preferences } from '../storage/preferences';

/** The text sizes Réglages offers, on top of the system's own setting: 100 %, 115 %, 135 %. */
export const TEXT_SCALES = [1, 1.15, 1.35] as const;

let current: number | null = null;
const listeners = new Set<() => void>();

function read() {
  if (current === null) {
    // Some tests stand in a partial `preferences`: no saved size reads as 100 %.
    const saved = typeof preferences.getTextScale === 'function' ? preferences.getTextScale() : 1;
    // An older build offered 125 %: it reads as the nearest size offered now.
    current = TEXT_SCALES.reduce((best, value) => Math.abs(value - saved) < Math.abs(best - saved) ? value : best, TEXT_SCALES[0]);
  }
  return current;
}

export const appTextScale = {
  get: read,
  /** Saves the size and redraws every text at once. */
  set(value: number) {
    current = value;
    preferences.setTextScale(value);
    listeners.forEach((listener) => listener());
  },
  next: () => TEXT_SCALES[(TEXT_SCALES.indexOf(read() as (typeof TEXT_SCALES)[number]) + 1) % TEXT_SCALES.length]!,
};

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function useAppTextScale() {
  return useSyncExternalStore(subscribe, read, read);
}
