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
