import { perfMark } from './perfMarkers';
import { loadNexusCore, type NexusCoreModule } from './nativeCoreModule';

// The Rust core (`core/`, exposed by the local module `nexus-core`). Where it is absent (iOS, web, or a missing
// native library), callers keep their JavaScript path.
let loaded: NexusCoreModule | null | undefined;

export function nativeCore(): NexusCoreModule | null {
  if (loaded === undefined) loaded = loadNexusCore();
  return loaded;
}

/**
 * Loads the core once the app is up and checks a round trip with data: `perf:app:core <ms>ms {"entries":3}` in
 * logcat. Returns false where the core is absent or the call fails.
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
