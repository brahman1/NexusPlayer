import { sameSource } from '../repositories/AggregationRepository';
import { contentHash } from '../utils/ids';

const raw = contentHash('{"title":"Heat"}');

it('leaves films as they were when only the channel directory changed', () => {
  const stored = { fingerprint: '[5,4,null]', raw_hash: raw };
  expect(sameSource(stored, 'movie', raw, 'null', 5, 5)).toBe(true);
  expect(sameSource(stored, 'episode', raw, 'null', 5, 5)).toBe(true);
  // A channel is named by the directory: it is read again.
  expect(sameSource(stored, 'channel', raw, 'null', 5, 5)).toBe(false);
  // New rules, a new raw entry or a correction still count for everyone.
  expect(sameSource(stored, 'movie', raw, 'null', 6, 5)).toBe(false);
  expect(sameSource(stored, 'movie', contentHash('{"title":"Heat 2"}'), 'null', 5, 5)).toBe(false);
  expect(sameSource({ fingerprint: '[5,5,null]', raw_hash: raw }, 'channel', raw, '{"separate":true}', 5, 5)).toBe(false);
  expect(sameSource({ fingerprint: '[5,5,null]', raw_hash: raw }, 'channel', raw, 'null', 5, 5)).toBe(true);
  // Rows written before the hash column are read again.
  expect(sameSource({ fingerprint: '[5,4,null]', raw_hash: null }, 'movie', raw, 'null', 5, 5)).toBe(false);
});
