/**
 * Runs one call at a time and keeps only the newest waiting one: a waiting call that a newer one
 * replaces resolves `undefined` without running. Catalog reads share one SQLite connection and a
 * running query cannot be interrupted, so without this a search per keystroke would queue every
 * stale search ahead of the last one.
 */
export function latestOnly<A extends unknown[], R>(task: (...args: A) => Promise<R>) {
  let running = false;
  let waiting: { args: A; resolve: (value: R | undefined) => void; reject: (error: unknown) => void } | null = null;
  const drain = async () => {
    running = true;
    while (waiting) {
      const call = waiting;
      waiting = null;
      try { call.resolve(await task(...call.args)); } catch (error) { call.reject(error); }
    }
    running = false;
  };
  return (...args: A) => new Promise<R | undefined>((resolve, reject) => {
    waiting?.resolve(undefined);
    waiting = { args, resolve, reject };
    if (!running) void drain();
  });
}
