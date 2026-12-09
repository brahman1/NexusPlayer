import { perfMark, setNativeMemoryProbe } from './perfMarkers';
import { loadNexusCore, type NexusCoreModule } from './nativeCoreModule';

// The Rust core (`core/`, exposed by the local module `nexus-core`). Where it is absent (web, tests, or a missing
// native library), callers keep their JavaScript path.
let loaded: NexusCoreModule | null | undefined;

const KB_PER_MB = 1024;

export function nativeCore(): NexusCoreModule | null {
  if (loaded !== undefined) return loaded;
  const core = (loaded = loadNexusCore());
  // The core's memory joins the JavaScript heap in the `perf` marks.
  if (core) {
    setNativeMemoryProbe(() => {
      const memory = core.nativeMemory();
      return { rustMb: Math.round(memory.rustKb / KB_PER_MB), sqliteMb: Math.round(memory.sqliteKb / KB_PER_MB), sqlitePeakMb: Math.round(memory.sqlitePeakKb / KB_PER_MB), connections: memory.connections };
    });
  }
  return loaded;
}

/**
 * Loads the core once the app is up and checks a round trip with data: `perf:app:core <ms>ms {"entries":3}` in
 * logcat or the Xcode console. Returns false where the core is absent or the call fails.
 */
export function checkNativeCore() {
  const startedAt = Date.now();
  const core = nativeCore();
  if (!core) return false;
  try {
    const entries = core.countCatalogEntries('[{"stream_id":1},{"stream_id":2},{"stream_id":3}]');
    perfMark('core', startedAt, { entries }, 'app');
    return entries === 3;
  } catch {
    if (__DEV__) console.warn('Rust core call failed');
    return false;
  }
}
