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
