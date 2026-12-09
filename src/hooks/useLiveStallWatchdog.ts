import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { LIVE_STALL_MS, LIVE_STALL_NOTICE_MS } from '../services/liveReconnect';

/** A pause the app did not ask for is confirmed after this long: going to the background pauses too. */
export const SYSTEM_PAUSE_CONFIRM_MS = 500;
/** The players pause by themselves as the app leaves: a pause this close to leaving is that one. */
const LEAVING_PAUSE_MS = 1_000;

type Handlers = {
  /** The picture stopped moving: `frozenAt` is when it last moved (a stream that ended: now). */
  onStall: (frozenAt: number) => void;
  /** Back in front after `awayMs`: the player paused itself as the app left (0: no pause seen), to play again. */
  onResume: (awayMs: number) => void;
  /**
   * The player was paused, not by the app and not for leaving it: while in front (another app took the
   * sound, a call, headphones out), or later while away (the viewer paused the picture in picture).
   */
  onSystemPause: () => void;
};

// iOS is 'inactive' during a call, Siri or the control centre: the player can be interrupted then.
// A state not known yet ('unknown') counts as in front: the app is showing the player.
const inFront = (state: AppStateStatus | null | undefined) => state !== 'background' && state !== 'inactive';

function cancel(timer: RefObject<ReturnType<typeof setTimeout> | null>) {
  if (timer.current) clearTimeout(timer.current);
  timer.current = null;
}

/**
 * Watches a live picture once it plays: when its position stops moving for `LIVE_STALL_MS`, `onStall` is
 * called once, so the stream is opened again instead of staying frozen. Only while `watching` (first
 * picture shown, not paused, no error) and the app is in front: a pause is not a freeze.
 *
 * The system pauses players by itself, out of the app's sight: going to the background (no picture in
 * picture on TV), another app taking the sound. Neither is a freeze: back in front a player that paused
 * itself as the app left is resumed (`onResume`); any other pause is reported (`onSystemPause`), to show
 * and keep, such as the viewer's own pause in the picture in picture.
 * React Native holds timers while the app is in the background: what was pending when the app left runs
 * only once it is back. So leaving and coming back are followed as they arrive, never through a timer.
 *
 * `advanced()` is called on each new position; `trip()` reports a stream that ended, at once;
 * `systemPaused(stillPaused)` reports that the player stopped playing without the app asking.
 * `stalled` turns true after `LIVE_STALL_NOTICE_MS` without a new position, to show the reconnection.
 */
export function useLiveStallWatchdog(watching: boolean, handlers: Handlers) {
  const [foreground, setForeground] = useState(() => inFront(AppState.currentState));
  const [stalled, setStalled] = useState(false);
  const front = useRef(inFront(AppState.currentState));
  const lastAdvance = useRef(0);
  const tripped = useRef(false);
  const pauseCheck = useRef<ReturnType<typeof setTimeout> | null>(null);
  // When the app last left, and the player's last pause since the picture last moved.
  const leftAt = useRef(0);
  const lastPause = useRef<{ at: number; stillPaused: () => boolean } | null>(null);
  // The stream ended while the app was away (in the picture in picture): opened again on return.
  const endedAway = useRef(false);
  const latest = useRef(handlers);
  const watchingRef = useRef(watching);
  useEffect(() => { latest.current = handlers; watchingRef.current = watching; });
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      const back = inFront(state) && !front.current;
      if (front.current && !inFront(state)) leftAt.current = Date.now();
      front.current = inFront(state);
      // A pause just before leaving (or coming back) is the background's.
      cancel(pauseCheck);
      setForeground(front.current);
      if (!back) return;
      lastAdvance.current = Date.now();
      const pause = lastPause.current;
      lastPause.current = null;
      if (!watchingRef.current) return;
      if (endedAway.current) { endedAway.current = false; tripped.current = true; latest.current.onStall(Date.now()); return; }
      if (!pause?.stillPaused()) latest.current.onResume(0);
      else if (Math.abs(pause.at - leftAt.current) <= LEAVING_PAUSE_MS) latest.current.onResume(Date.now() - leftAt.current);
      else latest.current.onSystemPause();
    });
    return () => { subscription.remove(); cancel(pauseCheck); };
  }, []);
  const active = watching && foreground;
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
    if (!active) return;
    // Counted from when watching starts (or resumes): a pause or the background is not a freeze.
    lastAdvance.current = Date.now();
    let lastTick = Date.now();
    const timer = setInterval(() => {
      // A tick that comes late means the JavaScript thread was busy (a classification batch on an
      // iPhone): the player's progress waited in the queue too, so that time is not a frozen picture.
      const now = Date.now();
      const late = now - lastTick - 1_000;
      lastTick = now;
      if (late > 500) lastAdvance.current += late;
      if (!front.current) return;
      const idle = now - lastAdvance.current;
      setStalled(idle >= LIVE_STALL_NOTICE_MS);
      if (idle >= LIVE_STALL_MS && !tripped.current) { tripped.current = true; latest.current.onStall(lastAdvance.current); }
    }, 1_000);
    return () => { clearInterval(timer); setStalled(false); };
  }, [active]);
  // A last position can come once the player paused for the app leaving: only in front does it mean the
  // pause is over (away, whether it still is paused is read on return).
  const advanced = useCallback(() => {
    lastAdvance.current = Date.now(); endedAway.current = false; setStalled(false);
    if (front.current) lastPause.current = null;
  }, []);
  const trip = useCallback(() => {
    if (watchingRef.current && !front.current) endedAway.current = true;
    if (!activeRef.current || !front.current || tripped.current) return;
    tripped.current = true; latest.current.onStall(Date.now());
  }, []);
  const systemPaused = useCallback((stillPaused: () => boolean) => {
    if (!watchingRef.current) return;
    lastPause.current = { at: Date.now(), stillPaused };
    if (!front.current || pauseCheck.current) return;
    pauseCheck.current = setTimeout(() => {
      pauseCheck.current = null;
      if (watchingRef.current && front.current && !tripped.current && stillPaused()) latest.current.onSystemPause();
    }, SYSTEM_PAUSE_CONFIRM_MS);
  }, []);
  return { advanced, trip, systemPaused, stalled: active && stalled };
}
