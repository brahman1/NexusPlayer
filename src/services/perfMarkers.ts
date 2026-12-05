// Timing markers readable in logcat (`adb logcat -s ReactNativeJS`): durations and counts only,
// never names, URLs or credentials. Lines read `perf:<area>:<name> <ms>ms {counts}`.
export type PerfArea = 'import' | 'app' | 'live' | 'vod' | 'guide' | 'detail' | 'search';

/** When the JavaScript bundle started: the origin of the app's startup marks. */
export const appStartedAt = Date.now();

export function perfMark(name: string, startedAt: number, counts?: Record<string, number>, area: PerfArea = 'import') {
  console.info(`perf:${area}:${name} ${Date.now() - startedAt}ms${counts ? ` ${JSON.stringify(counts)}` : ''}`);
}

const marked = new Set<string>();
/** A startup mark, written once per launch: time since the bundle started. */
export function startupMark(name: string) {
  if (marked.has(name)) return;
  marked.add(name);
  perfMark(name, appStartedAt, undefined, 'app');
}
