import { migrate, openSqlite, sqliteConnection, type Sqlite } from '../testSupport/sqliteConnection';
import type { ParsedM3uChannel } from '../services/m3uParser';
import { storeM3uImport } from '../repositories/M3uImportRepository';
import { replaceEpg } from '../repositories/EpgRepository';
import { syncXtreamSeriesEpisodes } from '../services/xtreamImportService';

let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));
jest.mock('../storage/credentialVault', () => ({ loadCredentials: async () => ({ username: 'bench', password: 'bench-local' }), saveCredentials: jest.fn(), deleteCredentials: jest.fn() }));
jest.mock('../services/xtreamClient', () => ({
  ...jest.requireActual('../services/xtreamClient'),
  fetchXtreamSeriesEpisodes: async () => Array.from({ length: 300 }, (_, index) => ({ id: String(index), season: 1 + Math.floor(index / 30), episode: 1 + (index % 30), name: `Épisode ${index}`, extension: 'mkv', durationSeconds: 2400, rawPayload: { id: String(index) } })),
}));

let db: Sqlite;
let calls = 0;
beforeEach(() => {
  db = openSqlite();
  migrate(db);
  calls = 0;
  const connection = sqliteConnection(db, () => { calls++; });
  mockDatabase = { ...connection, withExclusiveTransactionAsync: (task: (tx: unknown) => Promise<void>) => connection.withTransactionAsync(() => task(mockDatabase)) };
});
afterEach(() => db.close());

const channel = (index: number, group: string): ParsedM3uChannel => ({
  name: `FR| Chaîne ${index}`, streamUrl: `https://example.org/live/${index}.ts`, groupTitle: group,
  tvgId: `c${index}.fr`, tvgName: null, logoUrl: null, language: null, country: null, rawLine: `#EXTINF:-1,Chaîne ${index}`,
});

describe('batched import writes', () => {
  it('writes an M3U playlist with a few multi-row statements, in the file order', async () => {
    const channels = Array.from({ length: 600 }, (_, index) => channel(index, index % 3 ? 'Sport' : 'Info'));
    await storeM3uImport({ playlistId: 'p', name: 'Liste', sourceKind: 'm3u-url', endpoint: 'https://example.org/list.m3u', sourceFingerprint: 'f', channels });

    const rows = db.prepare('SELECT c.name, c.provider_order, g.name AS grp, g.position FROM channels c JOIN categories g ON g.id=c.category_id ORDER BY c.provider_order').all() as { name: string; provider_order: number; grp: string; position: number }[];
    expect(rows).toHaveLength(600);
    expect(rows[0]).toEqual({ name: 'FR| Chaîne 0', provider_order: 1, grp: 'Info', position: 0 });
    expect(rows[1]).toEqual({ name: 'FR| Chaîne 1', provider_order: 2, grp: 'Sport', position: 1 });
    expect((db.prepare("SELECT COUNT(*) AS n FROM aggregation_payloads WHERE kind='channel'").get() as { n: number }).n).toBe(600);
    // Only the attributes classification reads are kept: not the M3U line itself, nor the parsed copy.
    expect((db.prepare("SELECT payload FROM aggregation_payloads LIMIT 1").get() as { payload: string }).payload).toBe('{}');
    // Before: two or three native calls per channel (1,800 here).
    expect(calls).toBeLessThan(20);
  });

  it('writes a guide in multi-row statements and keeps only its window', async () => {
    const now = Date.now(), at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
    const programmes = Array.from({ length: 2000 }, (_, index) => ({ channelTvgId: `c${index % 50}`, title: `Émission ${index % 40}`, description: null, startsAt: at(index / 50), endsAt: at(index / 50 + 1) }));
    programmes.push({ channelTvgId: 'c0', title: 'Hier', description: null, startsAt: at(-30), endsAt: at(-29) });
    await replaceEpg('p', 'https://example.org/epg.xml', programmes, { etag: null, lastModified: null });

    expect((db.prepare('SELECT COUNT(*) AS n FROM epg_programmes').get() as { n: number }).n).toBe(2000);
    expect(db.prepare("SELECT 1 FROM epg_programmes WHERE title='Hier'").get()).toBeUndefined();
    // Before: one native call per programme.
    expect(calls).toBeLessThan(30);
  });

  it('writes the episodes of an opened series in multi-row statements', async () => {
    db.exec("INSERT INTO playlists(id,name,source_kind,endpoint,created_at,updated_at) VALUES('p','p','xtream','http://127.0.0.1:8099','now','now')");
    db.exec("INSERT INTO series(id,playlist_id,name,external_id) VALUES('s','p','Série','7')");
    calls = 0;
    expect(await syncXtreamSeriesEpisodes('s')).toBe(300);

    expect((db.prepare("SELECT COUNT(*) AS n FROM episodes WHERE series_id='s'").get() as { n: number }).n).toBe(300);
    expect(db.prepare("SELECT season_number, episode_number, stream_url FROM episodes WHERE name='Épisode 31'").get()).toEqual({ season_number: 2, episode_number: 2, stream_url: 'xtream://series/31.mkv' });
    expect((db.prepare("SELECT COUNT(*) AS n FROM aggregation_payloads WHERE kind='episode'").get() as { n: number }).n).toBe(300);
    // Before: two native calls per episode.
    expect(calls).toBeLessThan(20);
  });
});
