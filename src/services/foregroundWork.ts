/**
 * Work a screen waits for (building the Live catalog) goes before background catalog work. Reads and
 * JavaScript share one connection and one thread: a background loop that resumes at every pause of
 * the screen's work would take a whole batch each time. Background loops call `backgroundTurn()`
 * between batches and wait there while foreground work runs.
 */
let running = 0;
let waiting: (() => void)[] = [];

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

/** Yields to pending callbacks, then waits until no foreground work is running. */
export async function backgroundTurn() {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  while (running) await new Promise<void>((resolve) => waiting.push(resolve));
}
