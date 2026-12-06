import { bestLiveVariant, buildLiveCatalog, createLiveCatalogIndex, filterLiveCatalog, liveFacets, type LiveCatalogMemo, type LiveRecord } from '../services/liveCatalog';
import { correctionKey } from '../services/channelDirectory';
import { channelDisplayName, inferChannelMetadata } from '../services/channelPresentation';

const record = (id: string, name: string, categoryName = 'FR | SPORT', overrides: Partial<LiveRecord> = {}): LiveRecord => ({
  id, name, categoryName, playlistId: 'source', sourceName: 'My source', tvgId: null, tvgName: null,
  logoUrl: null, country: null, language: null, isFavorite: false, lastWatchedAt: null, ...overrides,
});

describe('Live channel catalog', () => {
  it.each([
    ['### FR | beIN.SPORTS_1 ... FHD ###', 'beIN Sports 1'],
    ['  # DZ # ENNAHAR.TV.. HD  ', 'Ennahar TV'],
    ['[FR] .. CANAL +   SPORT [1080P] #', 'Canal+ Sport'],
    ['TF1 +1 HD', 'TF1+1'],
    ['M6', 'M6'],
    ['FRANCE | # FRANCE 2 ... HD', 'France 2'],
    ['ALGERIE | ECHOUROUK.TV HD', 'Echourouk TV'],
    ['CNEWS HD', 'CNEWS'],
    ['النهار .. HD #', 'النهار'],
    ['TV5MONDE', 'TV5MONDE'],
    ['AR | beIN SPORTS 2 SD', 'beIN Sports 2'],
    ['8K beIN SP🅾RTS 1 ◉', 'beIN Sports 1'],
  ])('cleans decorations while preserving channel identity: %s', (raw, name) => {
    expect(channelDisplayName(raw)).toBe(name);
  });

  it('groups quality and language variants without dropping a single stream', () => {
    const catalog = buildLiveCatalog([
      record('1', 'FR | BEIN SPORTS 1 HD'), record('2', '# FR BEIN.SPORTS.1 FHD #'),
      record('3', 'FR | BEIN SPORTS 1 AR 4K'), record('4', 'FR | BEIN SPORTS 2 HD'),
    ]);
    expect(catalog).toHaveLength(3);
    expect(catalog.find((station) => station.variants.some((variant) => variant.id === '1'))?.variants.map((v) => v.id)).toEqual(['1', '2']);
    expect(catalog.find((station) => station.variants.some((variant) => variant.id === '3'))?.variants.map((v) => v.id)).toEqual(['3']);
    expect(catalog.reduce((total, station) => total + station.variants.length, 0)).toBe(4);
  });

  it('does not merge different countries, numbers, timeshifts or unknown names', () => {
    const catalog = buildLiveCatalog([
      record('1', 'beIN SPORTS 1 HD', 'FR | SPORT'), record('2', 'beIN SPORTS 1 HD', 'TR | SPORT'),
      record('3', 'TF1 HD', 'FR'), record('4', 'TF1 +1 HD', 'FR'),
      record('5', '###', ''), record('6', '...', ''),
    ]);
    expect(catalog).toHaveLength(6);
  });

  it('detects Algerian categories and common names even in generic Arabic folders', () => {
    expect(inferChannelMetadata('ECHOUROUK TV HD', 'AR | GENERAL')).toMatchObject({ country: 'DZ', language: 'ar' });
    expect(inferChannelMetadata('Chaîne locale', 'CHAINES ALGERIENNES')).toMatchObject({ country: 'DZ' });
    expect(inferChannelMetadata('قناة محلية', 'الجزائر')).toMatchObject({ country: 'DZ', language: 'ar' });
    expect(inferChannelMetadata('beIN SPORTS 1 AR HD', 'AR | SPORT')).toMatchObject({ country: null, language: 'ar' });
    expect(inferChannelMetadata('Canal 9', 'Argentina', 'Spanish', 'AR')).toMatchObject({ country: 'AR', language: 'es' });
  });

  it('combines facets against the same stream, preventing impossible language/quality combinations', () => {
    const catalog = buildLiveCatalog([
      record('fr', 'BEIN SPORTS 1 FR HD', 'FR | SPORT'), record('ar', 'BEIN SPORTS 1 AR 4K', 'FR | SPORT'),
    ]);
    expect(filterLiveCatalog(catalog, { network: 'beIN Sports', language: 'ar', quality: 'hd' })).toHaveLength(0);
    expect(filterLiveCatalog(catalog, { query: 'bein arabe 4K' })[0]?.variants.map((v) => v.id)).toEqual(['ar']);
    expect(filterLiveCatalog(catalog, { query: 'sport en arabe' })[0]?.variants.map((v) => v.id)).toEqual(['ar']);
    expect(filterLiveCatalog(catalog, { query: 'sports in Arabic' })[0]?.variants.map((v) => v.id)).toEqual(['ar']);
    expect(filterLiveCatalog(catalog, { query: 'be.in' })).toHaveLength(2);
  });

  it('keeps uncategorized and unknown-locale channels accessible and searches raw aliases', () => {
    const catalog = buildLiveCatalog([record('unknown', 'Station.Secret HD', '', { tvgName: 'Alias introuvable', tvgId: 'special.epg' })]);
    expect(filterLiveCatalog(catalog, {})).toHaveLength(1);
    expect(filterLiveCatalog(catalog, { query: 'introuvable' })[0]?.variants[0]?.id).toBe('unknown');
  });

  it('counts editorial editions separately and never picks a higher quality in a different language', () => {
    const catalog = buildLiveCatalog([record('fr', 'FR | TF1 HD'), record('en', 'FR | TF1 EN UHD'), record('fr2', 'FR | TF1 HD')]);
    const station = catalog.find(item => item.variants.some(v => v.id === 'fr'))!;
    expect(liveFacets(catalog).countries).toEqual([{ value: 'FR', count: 2 }]);
    expect(liveFacets(catalog).qualities).toHaveLength(2);
    expect(bestLiveVariant(station, ['fr']).id).toBe('fr');
    expect(bestLiveVariant(station).language).toBe('fr');
  });

  it('keeps numeric channel identities, international networks and legacy Arabic metadata correct', () => {
    const catalog = buildLiveCatalog([
      record('480', 'Station 480 HD'), record('720', 'Station 720 HD'), record('1080', 'Station 1080 HD'),
      record('arabic', 'beIN SPORTS 1 HD', 'AR | SPORT', { country: 'AR', language: 'es' }),
      record('tv1', 'TV 1 HD', 'FR'),
    ]);
    expect(catalog).toHaveLength(5);
    expect(catalog.find((item) => item.name === 'beIN Sports 1')?.variants[0]).toMatchObject({ country: null, language: 'ar' });
    expect(catalog.find((item) => item.name === 'TV 1')?.network).toBeNull();
  });

  it('searches the full catalog beyond the first pages and conserves every imported identifier', () => {
    const rows = Array.from({ length: 12000 }, (_, index) => record(String(index), `Station ${index} HD`, 'Unclassified'));
    rows.push(record('algerian', '# ENNAHAR.TV FHD #', 'AR | GENERAL'));
    const catalog = buildLiveCatalog(rows);
    expect(catalog.reduce((total, station) => total + station.variants.length, 0)).toBe(rows.length);
    expect(filterLiveCatalog(catalog, { query: 'Station 11999' })).toHaveLength(1);
    expect(filterLiveCatalog(catalog, { country: 'DZ' })[0]?.name).toBe('Ennahar TV');
  });
  it('derives again only the channels whose row or correction changed since the previous build', () => {
    const memo: LiveCatalogMemo = new Map();
    const build = (records: LiveRecord[], corrections = {}) => { const index = createLiveCatalogIndex(corrections, memo); index.add(records); return index.finish(); };
    const [tf1, m6, cnews] = [record('a', 'TF1 HD', 'FR | GENERAL'), record('b', 'M6 FHD', 'FR | GENERAL'), record('c', 'CNEWS', 'FR | INFO')];
    const records = [tf1, m6, cnews];
    const first = build(records);
    const variant = (stations: ReturnType<typeof build>, id: string) => stations.flatMap((station) => station.variants).find((item) => item.id === id)!;

    const unchanged = build(records.map((item) => ({ ...item })));
    expect(unchanged).toEqual(first);
    expect(variant(unchanged, 'a')).toBe(variant(first, 'a'));

    const renamed = build([tf1, { ...m6, name: 'W9 HD' }, cnews]);
    expect(variant(renamed, 'a')).toBe(variant(first, 'a'));
    expect(variant(renamed, 'b').displayName).toBe('W9');
    expect(renamed).toEqual(buildLiveCatalog([tf1, { ...m6, name: 'W9 HD' }, cnews]));

    const corrections = { [correctionKey('source', 'c')]: { name: 'CNews France' } };
    const corrected = build(records, corrections);
    expect(variant(corrected, 'c').displayName).toBe('CNews France');
    expect(corrected).toEqual(buildLiveCatalog(records, corrections));

    build([tf1, m6]);
    expect([...memo.keys()].sort()).toEqual(['a', 'b']);
  });
  it('takes unchanged channels from the catalog saved last, as a fresh build would derive them', () => {
    const corrections = { [correctionKey('source', 'c')]: { theme: 'news' as const } };
    const records = [record('a', 'TF1 HD', 'FR | GENERAL'), record('b', 'M6 FHD', 'FR | GENERAL'), record('c', 'CNEWS', 'FR | INFO'),
      record('d', 'AR: MBC 1', 'AR | GENERAL', { country: 'AE', language: 'ar' })];
    // Saved to disk and read back in the next session.
    const saved = JSON.parse(JSON.stringify(buildLiveCatalog(records, corrections))) as ReturnType<typeof buildLiveCatalog>;
    const seeds = new Map(saved.flatMap((station) => station.variants).map((variant) => [variant.id, variant]));
    const build = (rows: LiveRecord[], fix: typeof corrections | Record<string, never> = corrections) => { const index = createLiveCatalogIndex(fix, new Map(), seeds); index.add(rows); return index.finish(); };
    const variant = (stations: ReturnType<typeof build>, id: string) => stations.flatMap((station) => station.variants).find((item) => item.id === id)!;

    const unchanged = build(records.map((item) => ({ ...item })));
    expect(unchanged).toEqual(buildLiveCatalog(records, corrections));
    expect(variant(unchanged, 'a')).toBe(seeds.get('a'));
    // A renamed row, another country on the row, a correction removed: derived again.
    const changed = [records[0]!, { ...records[1]!, name: 'W9 HD' }, records[2]!, { ...records[3]!, country: 'SA' }];
    const rebuilt = build(changed, {});
    expect(rebuilt).toEqual(buildLiveCatalog(changed, {}));
    expect(variant(rebuilt, 'a')).toBe(seeds.get('a'));
    for (const id of ['b', 'c', 'd']) expect(variant(rebuilt, id)).not.toBe(seeds.get(id));
  });
});
