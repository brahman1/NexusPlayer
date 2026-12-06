import { experience } from '../storage/experience';
import { preferences } from '../storage/preferences';
const mockStores = new Map<string, Map<string, string>>();
jest.mock('react-native-mmkv', () => ({ createMMKV: ({ id }: { id: string }) => {
  const values = mockStores.get(id) ?? new Map(); mockStores.set(id, values);
  return { getString: (key: string) => values.get(key), set: (key: string, value: string) => values.set(key, value), remove: (key: string) => values.delete(key) };
} }));
jest.mock('../storage/preferences', () => ({ preferences: {
  getPreferredLanguages: () => [], getPreferredCountries: () => [], getPreferredThemes: () => [],
  setPreferredLanguages: jest.fn(), setPreferredCountries: jest.fn(), setPreferredThemes: jest.fn(),
} }));

beforeEach(() => { for (const values of mockStores.values()) values.clear(); });
it('keeps TV/audio/subtitle choices independent and stores no coordinates or stream URLs', () => {
  experience.set({ liveLanguages: ['ar'], audioLanguages: ['en'], subtitleLanguage: 'fr', countries: ['DZ'] });
  expect(experience.get()).toMatchObject({ liveLanguages: ['ar'], audioLanguages: ['en'], subtitleLanguage: 'fr' });
  expect(preferences.setPreferredCountries).toHaveBeenCalledWith(['DZ']);
  expect([...mockStores.values()][0]!.get('choices')).not.toMatch(/latitude|longitude|streamUrl|password/);
});
it('supports pausing learning, clearing recommendations separately from resume and bounded feedback', () => {
  experience.record('station', 45); expect(experience.history().station?.seconds).toBe(45);
  experience.set({ learnFromHistory: false }); experience.record('station', 100);
  expect(experience.history().station?.seconds).toBe(45);
  experience.lessOften('station'); expect(experience.less()).toEqual(['station']);
  experience.clearLearning(); expect(experience.history()).toEqual({}); expect(experience.less()).toEqual([]);
});

it('keeps the tracks chosen per series, for the series watched lately, and forgets them with the rest', () => {
  experience.rememberSeriesTrack('show', 'audio', { language: 'en' });
  experience.rememberSeriesTrack('show', 'subtitle', 'off');
  expect(experience.seriesTracks('show')).toMatchObject({ audio: { language: 'en' }, subtitle: 'off' });
  expect(experience.seriesTracks('other')).toBeNull();
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now');
  try {
    for (let index = 0; index < 200; index++) { clock.mockReturnValue(now + 1000 + index); experience.rememberSeriesTrack(`series-${index}`, 'audio', { language: 'fr' }); }
  } finally { clock.mockRestore(); }
  // Two hundred series at most: the oldest choice goes first.
  expect(experience.seriesTracks('show')).toBeNull();
  expect(experience.seriesTracks('series-0')).not.toBeNull();
  experience.clearLearning();
  expect(experience.seriesTracks('series-199')).toBeNull();
  // Learning paused: nothing new is kept.
  experience.set({ learnFromHistory: false });
  experience.rememberSeriesTrack('show', 'audio', { language: 'en' });
  expect(experience.seriesTracks('show')).toBeNull();
});

it('keeps the latest searches once each, and forgets them with the rest of the learning', () => {
  for (const query of ['tf1', 'avatar', '  Avatar ', 'a']) experience.rememberSearch(query);
  expect(experience.recentSearches()).toEqual(['Avatar', 'tf1']);
  for (let n = 0; n < 10; n++) experience.rememberSearch(`search ${n}`);
  expect(experience.recentSearches()).toHaveLength(8);
  expect(experience.recentSearches()[0]).toBe('search 9');
  experience.clearLearning();
  expect(experience.recentSearches()).toEqual([]);
  experience.set({ learnFromHistory: false });
  experience.rememberSearch('lupin');
  expect(experience.recentSearches()).toEqual([]);
});
