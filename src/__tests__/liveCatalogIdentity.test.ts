import { groupByIdentity } from '../repositories/LiveCatalogRepository';
import { correctionKey } from '../services/channelDirectory';
import { buildLiveCatalog, type LiveRecord } from '../services/liveCatalog';

jest.mock('../storage/database', () => ({ getDatabase: jest.fn() }));

const record = (id: string, name: string, categoryName: string): LiveRecord => ({
  id, name, categoryName, playlistId: 'source', sourceName: 'Source', tvgId: null, tvgName: null,
  logoUrl: null, country: null, language: null, isFavorite: id === 'b', lastWatchedAt: null,
});
const identity = (id: string) => ({ id, genres: [] });

describe('the stations of the channel catalog', () => {
  // Copies grouped by their names, each with its own identity in the catalog (unknown channels are not
  // merged by the catalog): one station, not one per copy (France 2 five times in « En direct maintenant »).
  const named = buildLiveCatalog([record('a', 'Chaîne Rare HD', 'FR| DIVERS'), record('b', 'Chaîne Rare FHD', 'FR| DIVERS'),
    record('c', 'Autre Chaîne', 'FR| AUTRES'), record('d', 'Autre Chaîne', 'FR| ENCORE')]);

  it('keeps the copies the names group together, and joins those the catalog identifies as one', () => {
    const canonical = new Map([['a', identity('canonical:a')], ['b', identity('canonical:b')], ['c', identity('canonical:c')], ['d', identity('canonical:c')]]);
    const stations = groupByIdentity(named, canonical, {});
    expect(stations.map((station) => [station.id, station.variants.map((variant) => variant.id).sort()])).toEqual([
      ['canonical:c', ['c', 'd']], ['canonical:a', ['a', 'b']],
    ]);
    expect(stations.find((station) => station.id === 'canonical:a')?.isFavorite).toBe(true);
  });

  it('leaves alone a copy the viewer split, here or in the catalog', () => {
    const canonical = new Map([['a', identity('canonical:a')], ['b', identity('canonical-split:b')], ['c', identity('canonical:c')], ['d', identity('canonical:d')]]);
    const split = groupByIdentity(named, canonical, { [correctionKey('source', 'd')]: { separate: true } });
    const of = (id: string) => split.find((station) => station.variants.some((variant) => variant.id === id))!;
    expect(of('b')).not.toBe(of('a'));
    expect(of('d')).not.toBe(of('c'));
    expect(of('d').id).toBe('canonical:d:d');
    expect(split.flatMap((station) => station.variants)).toHaveLength(4);
  });
});
