import { playbackPresence } from './playbackPresence';

/**
 * Work a screen waits for (building the Live catalog) goes before background catalog work. Reads and
 * JavaScript share one connection and one thread: a background loop that resumes at every pause of
 * the screen's work would take a whole batch each time. Background loops call `backgroundTurn()`
 * between batches and wait there while foreground work runs.
 *
 * The viewer goes first too. On an iPhone the classification, the guide and the search index run on
 * the thread that answers touches: they wait while the viewer taps or scrolls, while a channel starts,
 * and leave the thread a breath between batches while a player is open.
 */
let running = 0;
let waiting: (() => void)[] = [];
let lastActivity = 0;

/** After the last touch or key press: the next taps of a navigation come before a batch. */
export const ACTIVITY_QUIET_MS = 1_500;
/** A channel or a film starting: its first seconds have the thread and the network. */
export const PLAYER_START_MS = 15_000;
/** Between two batches while a player is open: controls and progress events get through. */
export const PLAYING_GAP_MS = 200;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function foregroundWork<T>(task: () => Promise<T>): Promise<T> {
  running++;
  try {
    return await task();
  } finally {
    running--;
    if (!running) {
      const resume = waiting;
      waiting = [];
      for (const next of resume) next();
    }
  }
}

/** A touch, a scroll or a remote key: background batches hold back for a moment. */
export function noteUserActivity(now = Date.now()) {
  lastActivity = now;
}

/** How long background work should still wait for the viewer, in ms (0: it may go). */
export function viewerWaitMs(now = Date.now()) {
  const touching = lastActivity + ACTIVITY_QUIET_MS - now;
  const starting = playbackPresence.active() ? playbackPresence.openedAt() + PLAYER_START_MS - now : 0;
  return Math.max(0, touching, starting);
}

/** Yields to pending callbacks, then waits until no foreground work runs and the viewer is not busy. */
export async function backgroundTurn() {
  await sleep(0);
  for (;;) {
    while (running) await new Promise<void>((resolve) => waiting.push(resolve));
    const wait = viewerWaitMs();
    if (!wait) break;
    await sleep(Math.min(wait, ACTIVITY_QUIET_MS));
  }
  if (playbackPresence.active()) await sleep(PLAYING_GAP_MS);
}
