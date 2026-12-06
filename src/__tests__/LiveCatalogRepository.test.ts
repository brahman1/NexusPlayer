import { LiveCatalogRepository, clearLiveCatalogCache, liveCatalogSaved } from '../repositories/LiveCatalogRepository';
import { getDatabase } from '../storage/database';

jest.mock('../storage/database', () => ({ getDatabase: jest.fn() }));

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
    expect(restored).toEqual(built);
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
