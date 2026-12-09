/**
 * Whether a player is open. Background work that uses the provider's connection (reading movie
 * details) waits meanwhile, so a match or a film never competes with it for the bandwidth.
 */
let open = 0;
let opened = 0;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };

export const playbackPresence = {
  active: () => open > 0,
  /** When the last player opened (ms): its start goes before background work. */
  openedAt: () => opened,
  /** A player opened; the function returned closes it (once). Fits a `useEffect`. */
  begin() {
    open++;
    opened = Date.now();
    notify();
    let closed = false;
    return () => {
      if (closed) return;
      closed = true;
      open--;
      notify();
    };
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
