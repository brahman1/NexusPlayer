import { homeShortlist, homeSnapshot } from '../storage/homeSnapshot';
import type { LiveStation } from '../services/liveCatalog';

const mockValues = new Map<string, string>();
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({
  getString: (key: string) => mockValues.get(key), set: (key: string, value: string) => mockValues.set(key, value), remove: (key: string) => mockValues.delete(key),
}) }));

const station = (index: number, extra: Partial<LiveStation> = {}): LiveStation => ({
  id: `s${index}`, name: `Station ${index}`, searchText: `station ${index}`, sortKey: `station ${index}`, network: null, country: 'US', logoUrl: null,
  theme: 'other', isFavorite: false, lastWatchedAt: null,
  variants: [{ id: `v${index}`, playlistId: 'p', name: `Station ${index}`, displayName: `Station ${index}`, sourceName: 'Source', categoryName: '', searchText: '', isFavorite: false, country: 'US', language: null, logoUrl: null, tvgId: null, tvgName: null, lastWatchedAt: null, quality: null }],
  ...extra,
} as LiveStation);

beforeEach(() => mockValues.clear());

describe('the channels saved for the home screen', () => {
  const ranked = Array.from({ length: 1000 }, (_, index) => station(index, {
    ...(index === 900 ? { isFavorite: true } : {}),
    ...(index === 910 ? { lastWatchedAt: '2026-12-01T20:00:00Z' } : {}),
    ...(index >= 950 && index < 960 ? { theme: 'sports' } : {}),
    ...(index === 990 ? { country: 'FR' } : {}),
  }));

  it('keeps the first channels and every one a home row could show, in ranked order', () => {
    const kept = homeShortlist(ranked, ['FR']).map((item) => item.id);
    expect(kept.slice(0, 240)).toEqual(ranked.slice(0, 240).map((item) => item.id));
    expect(kept).toEqual(expect.arrayContaining(['s900', 's910', 's955', 's990']));
    expect(kept).not.toContain('s500');
    expect(kept.indexOf('s900')).toBeLessThan(kept.indexOf('s990'));
  });

  it('comes back only for the catalog format it was saved with', () => {
    homeSnapshot.save('6:3:0', ranked.slice(0, 3), []);
    expect(homeSnapshot.read('6:3:0').map((item) => item.id)).toEqual(['s0', 's1', 's2']);
    expect(homeSnapshot.read('6:3:1')).toEqual([]);
  });

  it('is forgotten when a source is removed, and ignores a damaged save', () => {
    homeSnapshot.save('k', ranked.slice(0, 3), []);
    homeSnapshot.clear();
    expect(homeSnapshot.read('k')).toEqual([]);
    mockValues.set('stations', JSON.stringify({ key: 'k', stations: [{ id: 's0', variants: [] }] }));
    expect(homeSnapshot.read('k')).toEqual([]);
    mockValues.set('stations', '{oops');
    expect(homeSnapshot.read('k')).toEqual([]);
  });
});
