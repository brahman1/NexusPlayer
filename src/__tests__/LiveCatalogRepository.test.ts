import { LiveCatalogRepository, clearLiveCatalogCache, liveCatalogSaved, type LiveCatalog } from '../repositories/LiveCatalogRepository';
import { getDatabase } from '../storage/database';
import { liveCatalogSnapshot } from '../storage/liveCatalogSnapshot';
import * as perfMarkers from '../services/perfMarkers';

jest.mock('../storage/database', () => ({ getDatabase: jest.fn() }));

// A catalog read back at launch: its channels' derivations stay in the saved files until a rebuild needs them.
const withoutDerivations = (catalog: LiveCatalog) => {
  const copy = JSON.parse(JSON.stringify(catalog)) as LiveCatalog;
  for (const station of copy.stations) for (const variant of station.variants) delete variant.derivation;
  return copy;
};

describe('Live catalog data access', () => {
  beforeEach(clearLiveCatalogCache);
  // The catalog is saved in the background after each build: done before the next test.
  afterEach(() => liveCatalogSaved());
  it('reads every channel with a LEFT JOIN and shares one index between concurrent readers and tab returns', async () => {
    const sources = [{ id: 'source', name: 'Source', updated_at: 'one', last_synced_at: 'one', channel_count: 1 }];
    const getAllAsync = jest.fn().mockImplementation((sql: string) => sql.includes('FROM playlists') ? Promise.resolve(sources) : Promise.resolve([
      { id: 'orphan', playlistId: 'source', sourceName: 'Source', name: 'Ennahar HD', categoryName: '', isFavorite: 0, lastWatchedAt: null, logoUrl: null, tvgId: null, tvgName: null, country: null, language: null },
    ]));
    jest.mocked(getDatabase).mockResolvedValue({ getAllAsync, getFirstAsync: jest.fn().mockImplementation((sql: string) => Promise.resolve(sql.includes('catalog_revision') ? { value: 1 } : null)), runAsync: jest.fn().mockResolvedValue(undefined) } as never);
    const repo = new LiveCatalogRepository();
    const [first, second] = await Promise.all([repo.load(), repo.load()]);
    expect(first).toBe(second);
    await repo.load();
    const catalogCalls = getAllAsync.mock.calls.filter(([sql]) => sql.includes('FROM channels'));
    expect(catalogCalls).toHaveLength(1);
    expect(catalogCalls[0]?.[0]).toContain('LEFT JOIN categories');
    expect(catalogCalls[0]?.[0]).not.toMatch(/stream_url|WHERE.*category/);
    expect(catalogCalls[0]?.[0]).toContain('LIMIT ?');
    expect(first.sources[0]).toMatchObject({ imported: 1, expected: 1 });
    sources[0]!.updated_at = 'two';
    await repo.load();
    expect(getAllAsync.mock.calls.filter(([sql]) => sql.includes('FROM channels'))).toHaveLength(1);
    sources[0]!.name = 'Renamed';
    await repo.load();
    expect(getAllAsync.mock.calls.filter(([sql]) => sql.includes('FROM channels'))).toHaveLength(2);
  });

  it('starts from the catalog it saved, read once while its revision is checked', async () => {
    const sources = [{ id: 'source', name: 'Source', channel_count: 2 }];
    const getAllAsync = jest.fn().mockImplementation((sql: string) => sql.includes('FROM playlists') ? Promise.resolve(sources) : Promise.resolve([
      { id: 'a', playlistId: 'source', sourceName: 'Source', sourceKind: 'xtream', name: 'Ennahar HD', categoryName: 'AR', isFavorite: 1, lastWatchedAt: null, logoUrl: 'http://logo', tvgId: 'ennahar', tvgName: null, country: null, language: null, providerOrder: 2, canonicalId: 'x', canonicalKind: 'live', canonicalGenres: 'news', adult: 0, hidden: null },
      { id: 'b', playlistId: 'source', sourceName: 'Source', sourceKind: 'xtream', name: 'Ennahar FHD', categoryName: 'AR', isFavorite: 0, lastWatchedAt: null, logoUrl: null, tvgId: null, tvgName: null, country: null, language: null, providerOrder: null },
    ]));
    jest.mocked(getDatabase).mockResolvedValue({ getAllAsync, getFirstAsync: jest.fn().mockImplementation((sql: string) => Promise.resolve(sql.includes('catalog_revision') ? { value: 1 } : null)), runAsync: jest.fn().mockResolvedValue(undefined) } as never);
    const built = await new LiveCatalogRepository().load();
    await liveCatalogSaved();
    // What the query reads only to filter and group channels is not kept with them.
    expect(built.stations.flatMap(station => station.variants).some(variant => 'canonicalId' in variant || 'canonicalGenres' in variant)).toBe(false);
    clearLiveCatalogCache();
    const order: string[] = [];
    const getFirstAsync = jest.mocked(await getDatabase()).getFirstAsync as jest.Mock;
    getFirstAsync.mockImplementation((sql: string) => { if (sql.includes('live_catalog_revision')) order.push('revision'); return Promise.resolve(sql.includes('catalog_revision') ? { value: 1 } : null); });
    const readEach = liveCatalogSnapshot.readEach.bind(liveCatalogSnapshot);
    const read = jest.spyOn(liveCatalogSnapshot, 'readEach').mockImplementation((revision, consume) => { order.push('read'); return readEach(revision, consume); });
    const started = await new LiveCatalogRepository().load();
    expect(order).toEqual(['read', 'revision']);
    expect(JSON.parse(JSON.stringify(started))).toEqual(withoutDerivations(built));
    expect(getAllAsync.mock.calls.filter(([sql]) => sql.includes('FROM channels'))).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
    read.mockRestore();
  });

  it('takes unchanged channels from the derivations saved apart when a synchronization changed others', async () => {
    let counter = 1;
    const rows = [
      { id: 'a', playlistId: 'source', sourceName: 'Source', name: 'Ennahar HD', categoryName: 'AR', isFavorite: 0, lastWatchedAt: null, logoUrl: null, tvgId: null, tvgName: null, country: null, language: null },
      { id: 'b', playlistId: 'source', sourceName: 'Source', name: 'Echourouk TV', categoryName: 'AR', isFavorite: 0, lastWatchedAt: null, logoUrl: null, tvgId: null, tvgName: null, country: null, language: null },
    ];
    const getAllAsync = jest.fn().mockImplementation((sql: string) => Promise.resolve(sql.includes('FROM playlists') ? [{ id: 'source', name: 'Source', channel_count: 2 }] : rows));
    jest.mocked(getDatabase).mockResolvedValue({ getAllAsync, getFirstAsync: jest.fn().mockImplementation((sql: string) => Promise.resolve(sql.includes('catalog_revision') ? { value: counter } : null)), runAsync: jest.fn().mockResolvedValue(undefined) } as never);
    const built = await new LiveCatalogRepository().load();
    await liveCatalogSaved();
    clearLiveCatalogCache();
    const repository = new LiveCatalogRepository();
    await repository.load();
    // A synchronization renamed one channel: the other is taken as it was saved, derivation included.
    counter = 2;
    rows[1] = { ...rows[1]!, name: 'Echourouk News' };
    const marks = jest.spyOn(perfMarkers, 'perfMark');
    // Marked in the saved derivations only: what the rebuild takes from them shows.
    const readEach = liveCatalogSnapshot.readEach.bind(liveCatalogSnapshot);
    const read = jest.spyOn(liveCatalogSnapshot, 'readEach').mockImplementation((revision, consume, from = 0) =>
      readEach(revision, (part, index) => consume(from > 0 ? part.replace(/"ennahar/g, '"saved ennahar') : part, index), from));
    const rebuilt = await repository.load();
    expect(marks.mock.calls.find(([name]) => name === 'catalog-built')?.[2]).toMatchObject({ seeds: 2 });
    const station = (catalog: LiveCatalog, id: string) => catalog.stations.find(item => item.variants.some(variant => variant.id === id))!;
    expect(station(built, 'a').searchText).not.toContain('saved');
    expect(station(rebuilt, 'a').searchText).toContain('saved ennahar');
    expect(station(rebuilt, 'b').variants[0]!.name).toBe('Echourouk News');
    read.mockRestore();
    marks.mockRestore();
  });

  it('stops a rebuild that a newer revision made useless and hands over the newer catalog', async () => {
    let revision = 1, release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const page = Array.from({ length: 1024 }, (_, at) => ({ id: `c${String(at).padStart(4, '0')}`, playlistId: 'source', sourceName: 'Source', name: `Channel ${at}`, categoryName: '', isFavorite: 0, lastWatchedAt: null, logoUrl: null, tvgId: null, tvgName: null, country: null, language: null }));
    const pages: number[] = [];
    const getAllAsync = jest.fn().mockImplementation(async (sql: string, ...params: unknown[]) => {
      if (sql.includes('FROM playlists')) return [];
      const first = params.length === 1;
      pages.push(revision);
      // The first page read of the first rebuild waits until the newer rebuild reads its own.
      if (first && pages.length === 1) await held;
      if (first && pages.length === 2) release();
      return first ? page : [];
    });
    jest.mocked(getDatabase).mockResolvedValue({ getAllAsync, getFirstAsync: jest.fn().mockImplementation((sql: string) => Promise.resolve(sql.includes('catalog_revision') ? { value: revision } : null)), runAsync: jest.fn().mockResolvedValue(undefined) } as never);
    const repo = new LiveCatalogRepository();
    const older = repo.load();
    await new Promise((resolve) => setTimeout(resolve, 0));
    revision = 2;
    const newer = repo.load();
    const [stale, fresh] = await Promise.all([older, newer]);
    expect(stale).toBe(fresh);
    expect(fresh.streamCount).toBe(1024);
    // The older rebuild stopped after its first page: it never read the second one.
    expect(pages).toEqual([1, 2, 2]);
  });

  it('reads the saved catalog back after a restart instead of reading every channel again', async () => {
    const rows = Array.from({ length: 2500 }, (_, at) => ({ id: `c${String(at).padStart(4, '0')}`, playlistId: 'source', sourceName: 'Source', name: `Channel ${at}`, categoryName: '', isFavorite: 0, lastWatchedAt: null, logoUrl: null, tvgId: null, tvgName: null, country: null, language: null }));
    const getAllAsync = jest.fn().mockImplementation(async (sql: string, ...params: unknown[]) => {
      if (sql.includes('FROM playlists')) return [{ id: 'source', name: 'Source', channel_count: 2500 }];
      const after = params.length === 2 ? String(params[0]) : '';
      return rows.filter((row) => row.id > after).slice(0, Number(params.at(-1)));
    });
    jest.mocked(getDatabase).mockResolvedValue({ getAllAsync, getFirstAsync: jest.fn().mockImplementation((sql: string) => Promise.resolve(sql.includes('catalog_revision') ? { value: 1 } : null)), runAsync: jest.fn().mockResolvedValue(undefined) } as never);
    const built = await new LiveCatalogRepository().load();
    expect(built.stations).toHaveLength(2500);
    // The save runs after the catalog is handed over, one part per turn.
    for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
    clearLiveCatalogCache();
    const reads = getAllAsync.mock.calls.length;
    const restored = await new LiveCatalogRepository().load();
    expect(getAllAsync.mock.calls.slice(reads).filter(([sql]) => sql.includes('FROM channels'))).toHaveLength(0);
    expect(restored).toEqual(withoutDerivations(built));
  });

  it('retries failed index loads instead of caching the failure', async () => {
    let failed = false;
    const getAllAsync = jest.fn().mockImplementation((sql: string) => {
      if (sql.includes('FROM playlists')) return Promise.resolve([]);
      if (!failed) { failed = true; return Promise.reject(new Error('busy')); }
      return Promise.resolve([]);
    });
    jest.mocked(getDatabase).mockResolvedValue({ getAllAsync, getFirstAsync: jest.fn().mockImplementation((sql: string) => Promise.resolve(sql.includes('catalog_revision') ? { value: 1 } : null)), runAsync: jest.fn().mockResolvedValue(undefined) } as never);
    const repo = new LiveCatalogRepository();
    await expect(repo.load()).rejects.toThrow('busy');
    await expect(repo.load()).resolves.toMatchObject({ streamCount: 0, stations: [] });
  });

  it('preserves the index identity on unchanged tab returns and overlays activity without regrouping', async () => {
    let activity: unknown[] = [];
    const getAllAsync = jest.fn().mockImplementation((sql: string) => {
      if (sql.includes('FROM playlists')) return Promise.resolve([]);
      if (sql.includes('WHERE is_favorite')) return Promise.resolve(activity);
      return Promise.resolve([{ id: 'one', playlistId: 'source', sourceName: 'Source', name: 'TF1 HD', categoryName: 'FR', isFavorite: 0, lastWatchedAt: null, logoUrl: null, tvgId: null, tvgName: null, country: null, language: null }]);
    });
    jest.mocked(getDatabase).mockResolvedValue({ getAllAsync, getFirstAsync: jest.fn().mockImplementation((sql: string) => Promise.resolve(sql.includes('catalog_revision') ? { value: 1 } : null)), runAsync: jest.fn().mockResolvedValue(undefined) } as never);
    const repo = new LiveCatalogRepository();
    const first = await repo.load();
    expect(await repo.activity(first)).toBe(first);
    activity = [{ id: 'one', is_favorite: 1, last_watched_at: '2026-10-15T12:00:00Z' }];
    const updated = await repo.activity(first);
    expect(updated.stations[0]?.isFavorite).toBe(true);
    expect(await repo.load()).toBe(updated);
    expect(await repo.activity(updated)).toBe(updated);
    expect(getAllAsync.mock.calls.filter(([sql]) => sql.includes('LEFT JOIN categories'))).toHaveLength(1);
  });
});
