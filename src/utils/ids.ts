export function createId(prefix: string) {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${timestamp}_${random}`;
}

/**
 * A 53-bit hash of `value`'s UTF-16 code units (cyrb53), exact as a JavaScript number and as an SQLite
 * integer. `content_hash` of the Rust core (`core/src/js.rs`) gives the same value.
 */
export function contentHash(value: string) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    h1 = Math.imul(h1 ^ unit, 2654435761);
    h2 = Math.imul(h2 ^ unit, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

export function stableId(prefix: string, value: string) {
  'worklet';
  let hash = 2166136261;

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return `${prefix}_${(hash >>> 0).toString(36)}`;
}

/** New Xtream sources use lossless, source-scoped identities. Keep legacy IDs
 * unchanged so refreshing an installed source preserves favorites and progress. */
export function xtreamId(prefix: string, value: string) {
  if (value.startsWith('playlist2_') || (prefix === 'episode' && value.startsWith('series_v2_playlist2_'))) {
    return `${prefix}_v2_${value}`;
  }
  return stableId(prefix, value);
}
