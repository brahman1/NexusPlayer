import { createWorkletRuntime, runOnRuntimeAsync } from 'react-native-worklets';
import { processBatchJson, type ProcessedBatch } from './pipeline';
import type { RawContent, AggregationConfig } from './models';
import { parseM3u } from '../services/m3uParser';
import { parseM3uBytes } from './parse';
import { nativeCore } from '../services/nativeCore';
export async function parseM3uBytesOffThread(bytes:Uint8Array,charset?:string|null){
  runtime??=createWorkletRuntime({name:'Nexus catalog aggregation'});
  return runOnRuntimeAsync(runtime,parseM3uBytes,bytes,charset);
}
export async function parseM3uOffThread(content: string) {
  runtime ??= createWorkletRuntime({ name: 'Nexus catalog aggregation' });
  return runOnRuntimeAsync(runtime, parseM3u, content);
}
let runtime: ReturnType<typeof createWorkletRuntime> | null = null;
export async function normalizeOffThread(records: RawContent[], config: AggregationConfig) {
  const recordsJson = JSON.stringify(records), configJson = JSON.stringify(config);
  // Android, iOS and Apple TV: the Rust core normalizes and classifies (`core/src/normalize.rs`, the same JSON as
  // `processBatchJson`). The worklet stays where the core is absent, or if it refuses a batch.
  const core = nativeCore();
  if (core) {
    try {
      const startedAt = Date.now();
      const contents = JSON.parse(await core.normalizeBatchOffThread(recordsJson, configJson)) as ProcessedBatch['contents'];
      return { contents, stages: { normalization: Date.now() - startedAt, classification: 0 } } satisfies ProcessedBatch;
    } catch {
      if (__DEV__) console.warn('Rust normalization failed: worklet used');
    }
  }
  runtime ??= createWorkletRuntime({ name: 'Nexus catalog aggregation' });
  return JSON.parse(await runOnRuntimeAsync(runtime, processBatchJson, recordsJson, configJson)) as ProcessedBatch;
}
