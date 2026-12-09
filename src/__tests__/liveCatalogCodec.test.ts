import { buildLiveCatalog, type LiveRecord } from '../services/liveCatalog';
import { decodeLiveCatalog, encodeLiveCatalog, readDerivations } from '../services/liveCatalogCodec';

const row = (id: string, name: string, extra: Partial<LiveRecord> = {}): LiveRecord => ({ id, name, playlistId: 's', sourceName: 'Source', categoryName: 'FR | Sport',
  tvgId: null, tvgName: null, logoUrl: null, language: null, country: null, isFavorite: false, lastWatchedAt: null, ...extra });
// Saved as JSON: a field left undefined is not saved.
const asSaved = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

describe('the compact live catalog', () => {
  const stations = buildLiveCatalog([
    row('a1', 'beIN Sports 1 HD', { tvgId: 'bein1.fr', logoUrl: 'http://logo/a', providerOrder: 3, sourceKind: 'xtream', country: 'FR', language: 'fr' }),
    row('a2', 'beIN Sports 1 FHD', { logoUrl: 'http://logo/other', providerOrder: null, isFavorite: true, lastWatchedAt: '2026-12-09T10:00:00Z' }),
    row('b1', 'Ennahar', { playlistId: 't', sourceName: 'Other', categoryName: 'AR', tvgName: 'النهار', sourceKind: 'm3u-url' }),
    row('c1', 'Chaîne inconnue 4K', { categoryName: '' }),
  ]);
  for (const station of stations) for (const variant of station.variants) variant.derivation ??= [station.id, null, null, station.theme, station.network, variant.searchText, station.sortKey, ''];
  stations[0]!.variants[0]!.derivation![0] = 'another key';
  const catalog = { sources: [{ id: 's', name: 'Source', expected: 3, imported: 3 }], streamCount: 4, stations };

  // Saved parts read from `from` on, as `liveCatalogSnapshot.readEach` does.
  const reader = (parts: string[]) => async (from: number, consume: (part: string) => boolean) => {
    for (let index = from; index < parts.length; index++) if (!consume(parts[index]!)) break;
    return true;
  };

  it('reads back the stations and channels, then apart the derivations it saved', async () => {
    const parts = encodeLiveCatalog(catalog);
    const withoutDerivations = asSaved(catalog) as typeof catalog;
    for (const station of withoutDerivations.stations) for (const variant of station.variants) delete variant.derivation;
    expect(asSaved(decodeLiveCatalog(parts))).toEqual(withoutDerivations);
    const derivations = await readDerivations(reader(parts));
    expect(derivations).toEqual(new Map(stations.flatMap(station => station.variants.map(variant => [variant.id, variant.derivation]))));
    // Names repeated by channels are saved once.
    expect(parts.join('').split('FR | Sport').length - 1).toBe(1);
  });

  it('reads nothing saved by the former format, cut short or of the wrong kind', async () => {
    expect(decodeLiveCatalog([JSON.stringify({ sources: [], streamCount: 0 }), '[]'])).toBeNull();
    const parts = encodeLiveCatalog(catalog);
    expect(decodeLiveCatalog([parts[0]!, parts[1]!.slice(0, -3)])).toBeNull();
    expect(decodeLiveCatalog(parts.slice(0, 1))).toBeNull();
    expect(decodeLiveCatalog([parts[0]!, parts[1]!.replace('"a2"', '"a1"')])).toBeNull();
    expect(decodeLiveCatalog([parts[0]!, parts[1]!.replace('"beIN Sports 1 FHD"', '7')])).toBeNull();
    await expect(readDerivations(reader([parts[0]!, parts[1]!]))).resolves.toBeNull();
    expect(decodeLiveCatalog([parts[0]!.replace('"strings":[', '"strings":[1,'), parts[1]!])).toBeNull();
  });
});
