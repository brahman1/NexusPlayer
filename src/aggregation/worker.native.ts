import { createWorkletRuntime, runOnRuntimeAsync } from 'react-native-worklets';
import { processBatchJson, type ProcessedBatch } from './pipeline';
import type { RawContent, AggregationConfig } from './models';
import { parseM3u } from '../services/m3uParser';
import { parseM3uBytes } from './parse';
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
  runtime ??= createWorkletRuntime({ name: 'Nexus catalog aggregation' });
  return JSON.parse(await runOnRuntimeAsync(runtime, processBatchJson, JSON.stringify(records), JSON.stringify(config))) as ProcessedBatch;
}
