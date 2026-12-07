import { useSyncExternalStore } from 'react';

/**
 * True while films and series are being ranked (the catalog's classification), which goes on after the
 * import itself: the screens that show the import's progress say so instead of falling silent.
 */
let organizing = false;
const listeners = new Set<() => void>();

export const catalogOrganizing = {
  get: () => organizing,
  set(value: boolean) {
    if (organizing === value) return;
    organizing = value;
    for (const listener of [...listeners]) listener();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

export function useCatalogOrganizing() {
  return useSyncExternalStore(catalogOrganizing.subscribe, catalogOrganizing.get, catalogOrganizing.get);
}
