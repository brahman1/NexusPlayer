import type { NexusCoreModule } from './nativeCoreModule';

/** Loads the module `nexus-core`, which installs the Rust crate in Hermes. Null if the native library is missing. */
export function loadNexusCore(): NexusCoreModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('nexus-core') as NexusCoreModule;
  } catch {
    if (__DEV__) console.warn('Rust core unavailable');
    return null;
  }
}
