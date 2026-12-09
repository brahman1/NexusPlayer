// Timing markers readable in logcat (`adb logcat -s ReactNativeJS`): durations and counts only,
// never names, URLs or credentials. Lines read `perf:<area>:<name> <ms>ms {counts}`.
export type PerfArea = 'import' | 'app' | 'live' | 'vod' | 'guide' | 'detail' | 'search';

/** When the JavaScript bundle started: the origin of the app's startup marks. */
export const appStartedAt = Date.now();

type HermesStats = { js_heapSize?: number; js_allocatedBytes?: number; js_externalBytes?: number };
const MB = 1024 * 1024;

let nativeMemory: (() => Record<string, number>) | undefined;
/** Native memory to add to the marks (the Rust core's: `rustMb`, `sqliteMb`, `connections`). */
export function setNativeMemoryProbe(probe: (() => Record<string, number>) | undefined) {
  nativeMemory = probe;
}

function nativeCounts() {
  try {
    return nativeMemory?.();
  } catch {
    return undefined;
  }
}

/**
 * The JavaScript heap, in MB: reserved by Hermes (`heapMb`), holding objects, garbage included until the next
 * collection (`liveMb`), and outside it (`externalMb`: strings and buffers held by native memory). Absent off Hermes.
 */
export function memoryCounts(): Record<string, number> | undefined {
  const stats = (globalThis as { HermesInternal?: { getInstrumentedStats?: () => HermesStats } }).HermesInternal?.getInstrumentedStats?.();
  if (!stats?.js_heapSize) return undefined;
  return { heapMb: Math.round(stats.js_heapSize / MB), liveMb: Math.round((stats.js_allocatedBytes ?? 0) / MB), externalMb: Math.round((stats.js_externalBytes ?? 0) / MB), ...nativeCounts() };
}

export type ImportMarkKind = 'xtream' | 'm3u' | 'refresh' | 'media';
type ImportListener = { begin(kind: ImportMarkKind, startedAt: number): void; step(name: string, ms: number): void };
let importListener: ImportListener | undefined;
/** Where import marks also go (`importTimings.ts`: the steps shown on the Sources screen). */
export function setImportListener(listener: ImportListener | undefined) {
  importListener = listener;
}

/** An import or a refresh starts: the import marks from now on are its steps. */
export function beginImportMarks(kind: ImportMarkKind, startedAt: number) {
  try { importListener?.begin(kind, startedAt); } catch { /* Timings never stop an import. */ }
}

export function perfMark(name: string, startedAt: number, counts?: Record<string, number>, area: PerfArea = 'import') {
  const ms = Date.now() - startedAt;
  // Import marks carry the heap: a large source is what fills a 1 to 2 GB box.
  const all = area === 'import' ? { ...counts, ...memoryCounts() } : counts;
  console.info(`perf:${area}:${name} ${ms}ms${all && Object.keys(all).length ? ` ${JSON.stringify(all)}` : ''}`);
  if (area === 'import') try { importListener?.step(name, ms); } catch { /* Timings never stop an import. */ }
}

const marked = new Set<string>();
/** A startup mark, written once per launch: time since the bundle started. */
export function startupMark(name: string) {
  if (marked.has(name)) return;
  marked.add(name);
  perfMark(name, appStartedAt, undefined, 'app');
}

/**
 * `perf:app:memory` each time the JavaScript heap plus the core's native memory grew or shrank by 16 MB or more since
 * the last line, checked every 30 s: what the app keeps after an import, a guide or a long session. Returns the stop
 * function.
 */
export function watchMemory(every = 30_000) {
  let logged = 0;
  const check = () => {
    const counts = memoryCounts();
    const held = counts ? counts.heapMb! + (counts.rustMb ?? 0) + (counts.sqliteMb ?? 0) : 0;
    if (!counts || Math.abs(held - logged) < 16) return;
    logged = held;
    perfMark('memory', appStartedAt, counts, 'app');
  };
  check();
  const timer = setInterval(check, every);
  return () => clearInterval(timer);
}
