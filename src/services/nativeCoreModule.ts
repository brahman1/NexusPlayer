import type * as NexusCore from 'nexus-core';

export type NexusCoreModule = typeof NexusCore;

/** The Rust core is built for Android only so far (`nativeCoreModule.android.ts`): elsewhere it is absent. */
export function loadNexusCore(): NexusCoreModule | null {
  return null;
}
