import { migrate, openSqlite, sqliteConnection } from '../testSupport/sqliteConnection';
import { AggregationRepository } from '../repositories/AggregationRepository';

let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../storage/catalogParental', () => ({ catalogParental: { allowed: () => false } }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));

describe('pages of unchanged sources', () => {
  it('leave the word index as it was when the catalog changes before anything is written', async () => {
    const db = openSqlite(':memory:', true);
    migrate(db);
    db.exec("INSERT INTO playlists(id,name,source_kind,created_at,updated_at) VALUES('L','Live','xtream','now','now')");
    const channel = db.prepare("INSERT INTO channels(id,playlist_id,name,stream_url) VALUES(?,'L',?,?)");
    for (let i = 0; i < 1300; i++) channel.run(`L-ch${String(i).padStart(5, '0')}`, `FR | Chan ${i}`, `https://example.org/live/${i}`);
    const connection = sqliteConnection(db);
    let changeCatalog = false;
    mockDatabase = { ...connection, getAllAsync: async (sql: string, ...params: unknown[]) => {
      const rows = await connection.getAllAsync(sql, ...params);
      // The catalog moves while the first page is read: that page is unchanged, so it is skipped.
      if (changeCatalog && sql.startsWith('SELECT id,canonical_id,fingerprint,raw_json FROM aggregation_sources WHERE id IN')) {
        changeCatalog = false;
        db.exec('UPDATE aggregation_clock SET value=value+1');
      }
      return rows;
    } };
    const repository = new AggregationRepository();
    await repository.ensure();
    // Titles of a large import on the way: the pass defers its word index to a rebuild at its end.
    const payload = db.prepare("INSERT INTO aggregation_payloads(playlist_id,kind,legacy_id,payload) VALUES('L','movie',?,'{}')");
    db.exec('BEGIN');
    for (let i = 0; i < 25000; i++) payload.run(`title-${i}`);
    db.exec('COMMIT');
    const state = () => db.prepare('SELECT ready,rebuild FROM search_index_state').get();
    expect(state()).toEqual({ ready: 1, rebuild: 0 });
    changeCatalog = true;
    // One attempt, as `ensure` makes up to three.
    await expect((repository as unknown as { rebuild(): Promise<unknown> }).rebuild()).rejects.toThrow('Catalog changed during aggregation');
    expect(changeCatalog).toBe(false);
    // Nothing was written: the attempt that starts again decides the index as if this one never ran.
    expect(state()).toEqual({ ready: 1, rebuild: 0 });
    db.close();
  });
});
