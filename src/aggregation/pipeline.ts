import { normalizeBatch } from './normalize';
import { classifyBatch } from './classify';
import type { AggregationConfig, RawContent } from './models';
export function processBatch(records: RawContent[], config: AggregationConfig) {
  'worklet';
  const start = Date.now();
  const normalized = normalizeBatch(records, config);
  const classifiedAt = Date.now();
  const contents = classifyBatch(records, normalized, config);
  return { contents, stages: { normalization: classifiedAt - start, classification: Date.now() - classifiedAt } };
}
/**
 * Thread hop format: one JSON string each way. Worklet runtimes copy objects property by
 * property, which cost more than normalization itself on TV devices; a string is one copy.
 */
export function processBatchJson(recordsJson: string, configJson: string) {
  'worklet';
  return JSON.stringify(processBatch(JSON.parse(recordsJson) as RawContent[], JSON.parse(configJson) as AggregationConfig));
}
export type ProcessedBatch = ReturnType<typeof processBatch>;
