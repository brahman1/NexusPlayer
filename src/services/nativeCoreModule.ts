import type * as NexusCore from 'nexus-core';

export type NexusCoreModule = typeof NexusCore;

/** The Rust core runs on Android, iOS and Apple TV (`nativeCoreModule.native.ts`): on the web and in the tests it is absent. */
export function loadNexusCore(): NexusCoreModule | null {
  return null;
}
