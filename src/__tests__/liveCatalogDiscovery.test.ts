import { bestLiveVariant, buildLiveCatalog, classificationEvidence, contextualLiveFacets, filterLiveCatalog, type LiveRecord } from '../services/liveCatalog';
import { correctionKey, lookupChannel } from '../services/channelDirectory';
import { inferChannelMetadata } from '../services/channelPresentation';

const row = (id: string, name: string, rest: Partial<LiveRecord> = {}): LiveRecord => ({ id, name,
  playlistId: 'p', sourceName: 'Source', categoryName: '', tvgName: null, tvgId: null,
  logoUrl: null, country: null, language: null, isFavorite: false, lastWatchedAt: null, ...rest });

it('uses precise directory aliases and the channel topic instead of the whole network topic', () => {
  const catalog = buildLiveCatalog([row('lci', '### LCI HD ###', { categoryName: 'FR | GENERAL' }), row('gulli', 'GULLI FHD')]);
  expect(catalog.find(s => s.name === 'LCI')).toMatchObject({ network: 'TF1', theme: 'news' });
  expect(catalog.find(s => s.name === 'Gulli')).toMatchObject({ theme: 'kids' });
  expect(lookupChannel('TF1+1')).toBeNull();
  expect(lookupChannel('beIN Sports 100')).toBeNull();
});

it('never derives the spoken language from a country and marks the origin of hints', () => {
  expect(inferChannelMetadata('Local Channel', '', undefined, 'DZ').language).toBeNull();
  const [station] = buildLiveCatalog([row('1', 'Unknown HD', { categoryName: 'Algeria', sourceKind: 'xtream', country: 'DZ', language: 'ar' })]);
  expect(station!.variants[0]!.language).toBeNull();
  expect(classificationEvidence(station!.variants[0]!, 'language')).toEqual({ origin: 'unknown', confidence: 'unknown' });
});

it('preserves every stream and isolates conflicting EPG IDs, editions and unknown provider folders', () => {
  const rows = [row('1', 'TF1 HD', { tvgId: 'tf1.fr', language: 'fr' }),
    row('2', 'TF1 FHD BACKUP', { tvgId: 'tf1.fr', language: 'fr' }),
    row('3', 'TF1 HD', { tvgId: 'other.fr', language: 'fr' }),
    row('4', 'TF1 EN UHD'), row('5', 'Local HD', { categoryName: 'North' }), row('6', 'Local HD', { categoryName: 'South' })];
  const catalog = buildLiveCatalog(rows);
  expect(catalog).toHaveLength(5);
  expect(catalog.flatMap(s => s.variants.map(v => v.id)).sort()).toEqual(rows.map(r => r.id).sort());
  expect(catalog.find(s => s.variants.some(v => v.id === '1'))!.variants.map(v => v.id)).toEqual(['1', '2']);
});

it('adapts language choices to Sport and matches language and quality on the same variant', () => {
  const catalog = buildLiveCatalog([row('ar', 'BEIN SPORTS 1 AR HD'), row('fr', 'BEIN SPORTS 2 FR FHD'), row('en', 'LCI EN HD')]);
  expect(contextualLiveFacets(catalog, { theme: 'sports' }).languages.map(f => f.value).sort()).toEqual(['ar', 'fr']);
  expect(contextualLiveFacets(catalog, { theme: 'sports', language: 'ar' }).qualities).toEqual([{ value: 'hd', count: 1 }]);
  expect(filterLiveCatalog(catalog, { query: 'sport en arabe' }).map(s => s.variants[0]!.id)).toEqual(['ar']);
});

it('applies personal corrections without rewriting raw names, preserves alias search, and permits splitting', () => {
  const rows = [row('1', 'LCI HD'), row('2', 'LCI FHD')];
  const corrected = buildLiveCatalog(rows, Object.fromEntries(rows.map(r => [correctionKey(r.playlistId, r.id),
    { name: 'Mes informations', theme: 'news', language: 'fr', separate: true }])));
  expect(corrected).toHaveLength(2);
  expect(filterLiveCatalog(corrected, { query: 'LCI' })).toHaveLength(2);
  expect(corrected[0]!.variants[0]!.name).toBe('LCI HD');
  expect(classificationEvidence(corrected[0]!.variants[0]!, 'name').origin).toBe('personal');
  expect(filterLiveCatalog(corrected, { query: 'Mes informations' })).toHaveLength(2);
  expect(buildLiveCatalog(rows)).toHaveLength(1);
});

it('prefers recently working compatible versions, expires failures, and never crosses edition boundaries', () => {
  const [station] = buildLiveCatalog([row('hd', 'TF1 FR HD'), row('uhd', 'TF1 FR UHD')]);
  const now = 1_000_000;
  const health = { uhd: { success: false, at: now }, hd: { success: true, at: now } };
  expect(bestLiveVariant(station!, [], 'auto', health, now).id).toBe('hd');
  expect(bestLiveVariant(station!, [], 'best', { uhd: health.uhd }, now + 301_000).id).toBe('uhd');
});
