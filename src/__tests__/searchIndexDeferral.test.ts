import * as migrations from '../storage/migrations';
import { deferredSearchIndex } from '../repositories/AggregationRepository';

type Sqlite = { exec(sql: string): void; prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown; run(...params: unknown[]): unknown } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite };

let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../storage/catalogParental', () => ({ catalogParental: { allowed: () => false } }));

/** Rows numbered `from`..`to`, inserted by SQLite itself (tens of thousands). */
const numbered = (from: number, to: number, select: string) =>
  `WITH RECURSIVE n(i) AS (SELECT ${from} UNION ALL SELECT i+1 FROM n WHERE i<${to}) ${select}`;

describe('search index deferral during an aggregation pass', () => {
  it('rebuilds once when the pass brings many titles to a small or unreadable index, and updates in place otherwise', async () => {
    const db = new DatabaseSync(':memory:');
    for (let version = 1; version <= migrations.DATABASE_VERSION; version++) db.exec((migrations as unknown as Record<string, string>)[`migrationV${version}`]!);
    mockDatabase = {
      getAllAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).all(...params),
      getFirstAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) ?? null,
      runAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).run(...params),
      execAsync: async (sql: string) => db.exec(sql),
    };
    const store = mockDatabase as Parameters<typeof deferredSearchIndex>[0];
    db.exec("INSERT INTO playlists(id,name,source_kind,sync_status,created_at,updated_at) VALUES('p','p','xtream','ready','now','now')");

    // First import: nothing can be searched by word until the rebuild.
    expect(await deferredSearchIndex(store)).toBe('unreadable');
    db.exec('UPDATE search_index_state SET ready=1');
    expect(await deferredSearchIndex(store)).toBe('unreadable');

    db.exec("INSERT INTO search_documents(canonical_id,search_key,terms) VALUES('c0','casa','casa')");
    expect(await deferredSearchIndex(store)).toBeNull();
    // Left owed by an interrupted pass.
    db.exec('UPDATE search_index_state SET rebuild=1');
    expect(await deferredSearchIndex(store)).toBe('readable');
    db.exec('UPDATE search_index_state SET rebuild=0');

    // 20,000 provider entries not yet classified, against 1 indexed title.
    db.exec(numbered(1, 20_000, "INSERT INTO aggregation_payloads(playlist_id,kind,legacy_id,payload) SELECT 'p','movie','m'||i,'{}' FROM n"));
    expect(await deferredSearchIndex(store)).toBe('readable');
    // An index more than four times larger is cheaper to update in place.
    db.exec(numbered(1, 80_000, "INSERT INTO search_documents(canonical_id,search_key,terms) SELECT 'c'||i,'t'||i,'t' FROM n"));
    expect(await deferredSearchIndex(store)).toBeNull();
    db.exec("DELETE FROM search_documents WHERE canonical_id='c80000'");
    expect(await deferredSearchIndex(store)).toBe('readable');
    // Entries already classified are not new titles.
    db.exec("INSERT INTO canonical_contents(id,kind,title,search_key,metadata_json,status,adult,created_at,updated_at) VALUES('c0','movie','Casa','casa','{}','verified',0,'now','now')");
    db.exec(`INSERT INTO aggregation_sources(id,playlist_id,origin_kind,origin_id,legacy_kind,legacy_id,canonical_id,raw_json,normalized_json,decision_json,fingerprint)
      VALUES('s1','p','movie','o1','movie','m1','c0','{}','{}','{}','f')`);
    expect(await deferredSearchIndex(store)).toBeNull();
  });
});
