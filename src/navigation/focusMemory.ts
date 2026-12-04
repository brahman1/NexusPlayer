import { useSyncExternalStore } from 'react';

// The element each screen had in focus when the user left it, by screen path. Going back finds it again
// instead of jumping to the first card. In memory only: a cold start begins at each screen's top.
const lastFocused = new Map<string, string>();

export const focusMemory = {
  remember: (screen: string, key: string) => void lastFocused.set(screen, key),
  recall: (screen: string) => lastFocused.get(screen),
  forget: (screen: string) => void lastFocused.delete(screen),
};

// The path on screen, set by the root layout: cards read it without loading the router.
let currentScreen = '/';
const listeners = new Set<() => void>();

export function setCurrentScreen(path: string) {
  if (path === currentScreen) return;
  currentScreen = path;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useCurrentScreen() {
  return useSyncExternalStore(subscribe, () => currentScreen);
}
