import { migrate, openSqlite, sqliteConnection } from '../testSupport/sqliteConnection';
import { AggregationRepository } from '../repositories/AggregationRepository';
import { enqueueDatabaseWrite } from '../storage/databaseWrites';

// The pass the Rust core runs on Android (`core/src/aggregate.rs`): here a fake whose pages are given,
// to check what the repository keeps around it (transactions, clocks, cursor, metrics).
let mockDatabase: unknown;
let mockWriter: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase, openBatchWriter: async () => mockWriter }));
jest.mock('../storage/catalogParental', () => ({ catalogParental: { allowed: () => false } }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));

const batch = (fields: Record<string, unknown>) => JSON.stringify({ rows: 0, lastPageKey: '', skipped: false, processed: 0, unchanged: 0, created: 0, merged: 0,
  proposed: 0, unresolved: 0, channels: false, channelsChanged: false, sourceIds: [], searchIds: [], stages: {}, ...fields });

function setup(pages: Record<string, string>, written: Record<string, string>, onWrite: (db: ReturnType<typeof openSqlite>) => void = () => undefined) {
  const db = openSqlite(':memory:', true);
  migrate(db);
  db.exec("INSERT INTO playlists(id,name,source_kind,created_at,updated_at) VALUES('L','Live','xtream','now','now')");
  const connection = sqliteConnection(db);
  mockDatabase = connection;
  const calls: string[] = [];
  // Clocks as the core leaves them, before the repository moves them.
  let atWrite: unknown = null;
  let options: Record<string, unknown> | null = null;
  const tx = { ...connection, aggregateBatch: async (cursor: string) => {
    calls.push(`write ${cursor}`);
    expect((db.prepare('SELECT active FROM aggregation_bulk WHERE id=1').get() as { active: number }).active).toBe(1);
    onWrite(db);
    atWrite = clocks();
    return written[cursor]!;
  } };
  mockWriter = {
    // As `openBatchWriter`: through the application's single writer queue.
    transaction: (task: (database: unknown) => Promise<void>) => enqueueDatabaseWrite(() => { calls.push('transaction'); return connection.withTransactionAsync(() => task(tx)); }),
    close: async () => undefined,
    aggregation: {
      start: async (json: string) => { options = JSON.parse(json) as Record<string, unknown>; },
      prepare: async (cursor: string) => { calls.push(`prepare ${cursor}`); return pages[cursor]!; },
    },
  };
  const clocks = () => db.prepare('SELECT (SELECT value FROM aggregation_presentation_clock) AS presentation,(SELECT value FROM live_presentation_clock WHERE id=1) AS live').get();
  return { db, calls, clocks, atWrite: () => atWrite as { presentation: number; live: number }, options: () => options, rebuild: () => (new AggregationRepository() as unknown as { rebuild(): Promise<Record<string, unknown>> }).rebuild() };
}

describe('the classification pass of the core', () => {
  it('writes only the pages that changed and keeps the clocks, cursor and metrics', async () => {
    const { db, calls, clocks, atWrite, options, rebuild } = setup({
      '': batch({ rows: 2, lastPageKey: '0:b', skipped: true, unchanged: 2, channels: true, stages: { ingestion: 3 } }),
      '0:b': batch({ rows: 1, lastPageKey: '1:c', stages: { ingestion: 2 } }),
      '1:c': batch({ rows: 0 }),
    }, {
      '0:b': batch({ rows: 1, lastPageKey: '1:c', processed: 1, created: 1, unresolved: 1, stages: { writeCanonicals: 5 } }),
    });
    const metrics = await rebuild();
    // Pages are read outside any transaction. The unchanged one only marks the deferred word index
    // (a new database has none yet); the next one is written inside one.
    expect(calls).toEqual(['prepare ', 'transaction', 'prepare 0:b', 'transaction', 'write 0:b', 'prepare 1:c']);
    expect(options()).toMatchObject({ anyUnavailable: false, batch: 1024, epoch: 0, corrections: {} });
    expect(Array.isArray(options()!.directory)).toBe(true);
    expect(metrics).toMatchObject({ processed: 1, unchanged: 2, created: 1, unresolved: 1, complete: true });
    expect((metrics.stages as Record<string, number>).ingestion).toBe(5);
    expect((metrics.stages as Record<string, number>).writeCanonicals).toBe(5);
    // A movie page was written: the presentation clock moves, the live one does not.
    expect(clocks()).toEqual({ presentation: atWrite().presentation + 1, live: atWrite().live });
    expect(db.prepare('SELECT status,cursor FROM aggregation_jobs WHERE id=1').get()).toEqual({ status: 'ready', cursor: '' });
    expect(db.prepare('SELECT active FROM aggregation_bulk WHERE id=1').get()).toEqual({ active: 0 });
    db.close();
  });

  it('goes on with the following pages in the same transaction while it has time', async () => {
    const { db, calls, rebuild } = setup({
      '': batch({ rows: 1, lastPageKey: '1:a' }),
      '1:a': batch({ rows: 1, lastPageKey: '1:b', skipped: true, unchanged: 1 }),
      '1:b': batch({ rows: 1, lastPageKey: '1:c' }),
      '1:c': batch({ rows: 0 }),
    }, {
      '': batch({ rows: 1, lastPageKey: '1:a', processed: 1, created: 1 }),
      '1:b': batch({ rows: 1, lastPageKey: '1:c', processed: 1, merged: 1 }),
    });
    const metrics = await rebuild();
    // The following pages are read inside the transaction, after the page before them is written.
    expect(calls).toEqual(['prepare ', 'transaction', 'write ', 'prepare 1:a', 'prepare 1:b', 'write 1:b', 'prepare 1:c']);
    expect(metrics).toMatchObject({ processed: 2, unchanged: 1, created: 1, merged: 1, complete: true });
    expect(db.prepare('SELECT status FROM aggregation_jobs WHERE id=1').get()).toEqual({ status: 'ready' });
    db.close();
  });

  it('commits once its time is spent, and reads the next page outside the transaction', async () => {
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    // Each page takes two seconds to write: past the budget after the first.
    const { db, calls, rebuild } = setup({
      '': batch({ rows: 1, lastPageKey: '1:a' }),
      '1:a': batch({ rows: 1, lastPageKey: '1:b' }),
      '1:b': batch({ rows: 0 }),
    }, {
      '': batch({ rows: 1, lastPageKey: '1:a', processed: 1 }),
      '1:a': batch({ rows: 1, lastPageKey: '1:b', processed: 1 }),
    }, () => { now += 2000; });
    await expect(rebuild()).resolves.toMatchObject({ processed: 2 });
    expect(calls).toEqual(['prepare ', 'transaction', 'write ', 'prepare 1:a', 'transaction', 'write 1:a', 'prepare 1:b']);
    jest.restoreAllMocks();
    db.close();
  });

  it('ends its transaction after the page being written when another write waits', async () => {
    let other: Promise<void> | null = null;
    const { db, calls, rebuild } = setup({
      '': batch({ rows: 1, lastPageKey: '1:a' }),
      '1:a': batch({ rows: 1, lastPageKey: '1:b' }),
      '1:b': batch({ rows: 0 }),
    }, {
      '': batch({ rows: 1, lastPageKey: '1:a', processed: 1 }),
      '1:a': batch({ rows: 1, lastPageKey: '1:b', processed: 1 }),
    }, () => { other ??= enqueueDatabaseWrite(async () => { calls.push('other write'); }); });
    await expect(rebuild()).resolves.toMatchObject({ processed: 2 });
    await other;
    expect(calls).toEqual(['prepare ', 'transaction', 'write ', 'other write', 'prepare 1:a', 'transaction', 'write 1:a', 'prepare 1:b']);
    db.close();
  });

  it('moves the live clock when a channel changed', async () => {
    const { db, clocks, atWrite, rebuild } = setup({
      '': batch({ rows: 1, lastPageKey: '0:a', channels: true, channelsChanged: true }),
      '0:a': batch({ rows: 0 }),
    }, { '': batch({ rows: 1, lastPageKey: '0:a', processed: 1, channels: true, channelsChanged: true }) });
    await rebuild();
    expect(clocks()).toEqual({ presentation: atWrite().presentation + 1, live: atWrite().live + 1 });
    db.close();
  });

  it('builds the indexes only the screens read once, at the end of the first pass', async () => {
    const indexes = (db: ReturnType<typeof openSqlite>) => (db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name IN('canonical_kind_recent','canonical_kind_adult','canonical_category_contents') ORDER BY name").all() as { name: string }[]).map(row => row.name);
    let during: string[] = [];
    const { db, rebuild } = setup({
      '': batch({ rows: 1, lastPageKey: '1:a' }),
      '1:a': batch({ rows: 0 }),
    }, { '': batch({ rows: 1, lastPageKey: '1:a', processed: 1 }) }, written => { during = indexes(written); });
    const all = ['canonical_category_contents', 'canonical_kind_adult', 'canonical_kind_recent'];
    expect(indexes(db)).toEqual(all);
    await rebuild();
    expect(during).toEqual([]);
    expect(indexes(db)).toEqual(all);
    // Later passes write with the screens reading: the indexes stay.
    db.exec('UPDATE aggregation_clock SET value=value+1');
    await rebuild();
    expect(during).toEqual(all);
    db.close();
  });

  it('gives up when the catalog changes between the read and the write', async () => {
    const { db, calls, rebuild } = setup({ '': batch({ rows: 1, lastPageKey: '0:a' }) }, {}, () => undefined);
    const prepare = (mockWriter as { aggregation: { prepare(cursor: string): Promise<string> } }).aggregation.prepare;
    (mockWriter as { aggregation: { prepare(cursor: string): Promise<string> } }).aggregation.prepare = async cursor => {
      const page = await prepare(cursor);
      db.exec('UPDATE aggregation_clock SET value=value+1');
      return page;
    };
    await expect(rebuild()).rejects.toThrow('Catalog changed during aggregation');
    // Nothing is written: the transaction is rolled back, as the TypeScript pass does.
    expect(calls).toEqual(['prepare ', 'transaction']);
    expect(db.prepare('SELECT COUNT(*) AS n FROM aggregation_sources').get()).toEqual({ n: 0 });
    db.close();
  });
});
