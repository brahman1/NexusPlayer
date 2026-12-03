import { createMMKV } from 'react-native-mmkv';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';
import { buildLiveCatalog, type LiveRecord } from '../services/liveCatalog';

const storage = createMMKV({ id: 'nexusplayer.live-catalog' });
const channel: LiveRecord = { id: 'stable-channel', playlistId: 'stable-source', name: 'TF1 HD', categoryName: 'FR', sourceName: 'My source',
  country: null, language: null, tvgId: null, tvgName: null, logoUrl: null, isFavorite: false, lastWatchedAt: null };
beforeEach(() => storage.clearAll());

it('keeps personal corrections after source refresh and restores automatic classification explicitly', () => {
  liveCatalogPreferences.save([channel], { name: 'Ma chaîne', language: 'ber', country: 'DZ', theme: 'news' });
  const revision = liveCatalogPreferences.revision();
  const refreshed = { ...channel, name: '### TF1 FHD ###', sourceName: 'Refreshed source' };
  const [station] = buildLiveCatalog([refreshed], liveCatalogPreferences.read());
  expect(station).toMatchObject({ name: 'Ma chaîne', country: 'DZ', theme: 'news' });
  expect(station!.variants[0]!.name).toBe(refreshed.name);
  expect(station!.variants[0]!.language).toBe('ber');
  liveCatalogPreferences.save([channel], null);
  expect(liveCatalogPreferences.revision()).toBeGreaterThan(revision);
  expect(buildLiveCatalog([refreshed], liveCatalogPreferences.read())[0]!.name).toBe('TF1');
});

it('isolates source identifiers and recovers from malformed personal data', () => {
  liveCatalogPreferences.save([channel], { name: 'Personal name' });
  expect(buildLiveCatalog([{ ...channel, playlistId: 'other' }], liveCatalogPreferences.read())[0]!.name).toBe('TF1');
  storage.set('corrections', '{broken');
  expect(liveCatalogPreferences.read()).toEqual({});
  storage.set('corrections', JSON.stringify({ test: { theme: 'wrong', country: '../secrets', language: 42, separate: 'yes' } }));
  expect(liveCatalogPreferences.read()).toEqual({ test: {} });
});

it('stores bounded first-frame/failure observations without media URLs and tolerates damaged history', () => {
  for (let i = 0; i < 350; i++) liveCatalogPreferences.recordPlayback(`channel-${i}`, i % 2 === 0);
  expect(Object.keys(liveCatalogPreferences.health())).toHaveLength(300);
  const last = liveCatalogPreferences.health()['channel-349'];
  expect(last).toMatchObject({ success: false });
  expect(storage.getString('health')).not.toMatch(/https?:|password|streamUrl/);
  storage.set('health', JSON.stringify({ bad: { at: 'yesterday', success: 'yes' } }));
  expect(liveCatalogPreferences.health()).toEqual({});
});
