import { processBatch } from './pipeline';
import type { RawContent, AggregationConfig } from './models';
import { parseM3u } from '../services/m3uParser';
import { parseM3uBytes } from './parse';
export async function parseM3uBytesOffThread(bytes:Uint8Array,charset?:string|null){return parseM3uBytes(bytes,charset);}
export async function parseM3uOffThread(content: string) { return parseM3u(content); }
export async function normalizeOffThread(records: RawContent[], config: AggregationConfig) {
  return processBatch(records, config);
}
