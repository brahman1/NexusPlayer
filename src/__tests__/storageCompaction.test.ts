import * as migrations from '../storage/migrations';
import { openSqlite, sqliteConnection, type Sqlite } from '../testSupport/sqliteConnection';
import { compactStoredRecords } from '../repositories/sourceRemoval';
import { releaseFreePages } from '../storage/freePages';

jest.mock('../storage/database', () => ({ getDatabase: jest.fn(), openBatchWriter: jest.fn() }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));

const migrateUpTo = (db: Sqlite, last: number) => {
  for (let version = 1; version <= last; version++) db.exec((migrations as unknown as Record<string, string>)[`migrationV${version}`]!);
};
/** The batch writer as the app opens it: each task in its own transaction. */
const writer = (db: Sqlite) => {
  const connection = sqliteConnection(db);
  return { transaction: (task: (tx: typeof connection) => Promise<void>) => connection.withTransactionAsync(() => task(connection)), close: async () => undefined };
};
const clock = (db: Sqlite) => (db.prepare('SELECT value FROM aggregation_clock').get() as { value: number }).value;

describe('a database written before V38', () => {
  it('drops what nothing reads from provider records and identities, in the background, without classifying again', async () => {
    const db = openSqlite(':memory:', true);
    migrateUpTo(db, 37);
    db.exec(`INSERT INTO playlists(id,name,source_kind,created_at,updated_at) VALUES('p','p','xtream','now','now');
      INSERT INTO aggregation_payloads(playlist_id,kind,legacy_id,payload) VALUES
        ('p','movie','m1','{"stream_id":1,"name":"Heat","stream_icon":"http://x/y.jpg","tmdb":"949","direct_source":"http://h/u/p/1.mkv","plot":"A heist.","num":3}'),
        ('p','movie','m2','{"tmdb":"1"}'), ('p','movie','m3','not json');
      INSERT INTO canonical_contents(id,kind,title,search_key,metadata_json,status,created_at,updated_at) VALUES
        ('c1','movie','Heat','heat','{"kind":"movie","metadata":{"language":"fr","plot":"A heist.","cast":"Al Pacino","rating":8}}','unverified','now','now');`);
    db.exec(migrations.migrationV38);
    expect(db.prepare("SELECT task FROM pending_cleanups WHERE task='compact-records'").all()).toHaveLength(1);
    const before = clock(db);

    await compactStoredRecords(writer(db) as never);
    const payloads = db.prepare('SELECT legacy_id, payload FROM aggregation_payloads ORDER BY legacy_id').all();
    expect(payloads).toEqual([
      { legacy_id: 'm1', payload: '{"tmdb":"949","plot":"A heist.","num":3}' },
      { legacy_id: 'm2', payload: '{"tmdb":"1"}' },
      // A record that cannot be read is left as it is.
      { legacy_id: 'm3', payload: 'not json' },
    ]);
    expect(JSON.parse((db.prepare("SELECT metadata_json FROM canonical_contents WHERE id='c1'").get() as { metadata_json: string }).metadata_json))
      .toEqual({ kind: 'movie', metadata: { language: 'fr' } });
    // Neither change asks for a classification pass, and the task is done.
    expect(clock(db)).toBe(before);
    expect(db.prepare('SELECT active FROM storage_compaction').get()).toEqual({ active: 0 });
    expect(db.prepare("SELECT task FROM pending_cleanups WHERE task='compact-records'").all()).toEqual([]);
    // A provider record changed later still does.
    db.exec(`UPDATE aggregation_payloads SET payload='{"tmdb":"2"}' WHERE legacy_id='m2'`);
    expect(clock(db)).toBe(before + 1);
    db.close();
  });

  it('owes no compaction and no word index rebuild when it holds no catalog', () => {
    const db = openSqlite(':memory:', true);
    migrateUpTo(db, 38);
    expect(db.prepare("SELECT task FROM pending_cleanups WHERE task='compact-records'").all()).toEqual([]);
    expect(db.prepare('SELECT ready, rebuild FROM search_index_state').get()).toEqual({ ready: 1, rebuild: 0 });
    db.close();
  });
});

describe('free pages', () => {
  it('are given back a few MB per transaction in a database created with incremental vacuum', async () => {
    const db = openSqlite(':memory:');
    db.exec('PRAGMA auto_vacuum = INCREMENTAL; CREATE TABLE t(v TEXT);');
    db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000) INSERT INTO t SELECT hex(randomblob(1000)) FROM n`);
    db.exec('DELETE FROM t');
    const free = (db.prepare('PRAGMA freelist_count').get() as { freelist_count: number }).freelist_count;
    expect(free).toBeGreaterThan(2048);
    let pauses = 0;
    expect(await releaseFreePages(writer(db).transaction as never, async () => { pauses++; })).toBe(free);
    expect(pauses).toBe(Math.ceil(free / 2048) - 1);
    expect(db.prepare('PRAGMA freelist_count').get()).toEqual({ freelist_count: 0 });
    db.close();
  });

  it('stay in an older database, for the next writes to reuse', async () => {
    const db = openSqlite(':memory:');
    db.exec('CREATE TABLE t(v TEXT); INSERT INTO t VALUES (hex(randomblob(100000))); DELETE FROM t;');
    expect(await releaseFreePages(writer(db).transaction as never)).toBe(0);
    db.close();
  });
});
