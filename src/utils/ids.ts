export function createId(prefix: string) {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${timestamp}_${random}`;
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
