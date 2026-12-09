import { NORMALIZE_PAYLOAD_FIELDS } from '../aggregation/normalize';
import type { NormalizedContent } from '../aggregation/models';

/**
 * Fields of a provider's record that something reads back: classification (`NORMALIZE_PAYLOAD_FIELDS`), the
 * provider's channel order (`num`, V35) and the days of replay (`tv_archive`, `tv_archive_duration`). The rest
 * (artwork, trailers, direct addresses that can carry the account, the M3U line itself) is not kept: it was
 * about two thirds of `aggregation_payloads`. Same list in `core/src/xtream.rs` (`PROVIDER_PAYLOAD_FIELDS`).
 */
export const PROVIDER_PAYLOAD_FIELDS: ReadonlySet<string> = new Set<string>([...NORMALIZE_PAYLOAD_FIELDS, 'num', 'tv_archive', 'tv_archive_duration']);

/** The kept fields of a provider record, in the record's own order (the core writes the same text). */
export function providerPayload(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) if (PROVIDER_PAYLOAD_FIELDS.has(key)) kept[key] = value;
  return kept;
}

/**
 * Provider details normalization records as evidence (`metadata.plot`, `cast`…) that nothing reads back from an
 * identity: the screens read them from the title's own row (`movies.plot`), matching and merges never. They were
 * stored three times (provider record, title row, identity). Same list in `core/src/aggregate.rs`.
 */
export const UNSTORED_EVIDENCE = ['original_title', 'original_name', 'plot', 'director', 'cast', 'production_countries', 'duration', 'rating', 'releaseDate'] as const;

/** The JSON an identity keeps: the normalized value without `UNSTORED_EVIDENCE`, keys in the same order. */
export function storedContentJson(value: NormalizedContent) {
  if (!UNSTORED_EVIDENCE.some(field => field in value.metadata)) return JSON.stringify(value);
  const metadata = { ...value.metadata };
  for (const field of UNSTORED_EVIDENCE) delete metadata[field];
  return JSON.stringify({ ...value, metadata });
}
