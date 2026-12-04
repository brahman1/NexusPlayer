import * as migrations from '../storage/migrations';
import { coordinateDatabaseWrites } from '../storage/databaseWrites';
import { purgeOrphanRows } from '../storage/orphanRows';
import { SQLitePlaylistRepository } from '../repositories/SQLitePlaylistRepository';
import { finishSourceRemovals } from '../repositories/sourceRemoval';

type Sqlite = { exec(sql: string): void; close(): void; prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown; run(...params: unknown[]): { changes: number | bigint } } };
/* eslint-disable @typescript-eslint/no-require-imports */
const { mkdtempSync, rmSync } = require('node:fs') as { mkdtempSync(prefix: string): string; rmSync(path: string, options: { recursive: boolean; force: boolean }): void };
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...parts: string[]): string };
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string, options?: { enableForeignKeyConstraints?: boolean }) => Sqlite };
// Like expo-sqlite's connections (Node's enables foreign keys by default).
/* eslint-enable @typescript-eslint/no-require-imports */
const openWithoutForeignKeys = () => new DatabaseSync(file, { enableForeignKeyConstraints: false });

// The app's connections, on a real SQLite file: each new connection starts with foreign keys off.
const connection = (db: Sqlite) => ({
  execAsync: async (sql: string) => db.exec(sql),
  runAsync: async (sql: string, ...params: unknown[]) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
  getAllAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).all(...params),
  getFirstAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) ?? null,
  withTransactionAsync: async (task: () => Promise<void>) => {
    db.exec('BEGIN');
    try { await task(); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; }
  },
  closeAsync: async () => db.close(),
});

let directory: string;
let file: string;
let main: Sqlite;
let mockDatabase: unknown;
let mockBatchWriter: () => Promise<unknown>;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase, openBatchWriter: () => mockBatchWriter() }));

const count = (sql: string) => Number((main.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get() as { n: number }).n);
function seed(db: Sqlite, playlist: string) {
  const now = '2026-12-04T00:00:00Z';
  db.prepare("INSERT INTO playlists(id, name, source_kind, created_at, updated_at) VALUES (?, ?, 'xtream', ?, ?)").run(playlist, playlist, now, now);
  db.prepare("INSERT INTO categories(id, playlist_id, name, kind) VALUES (?, ?, 'Films', 'movie')").run(`${playlist}:cat`, playlist);
  db.prepare("INSERT INTO channels(id, playlist_id, name, stream_url) VALUES (?, ?, 'TF1', 'http://x')").run(`${playlist}:ch`, playlist);
  db.prepare("INSERT INTO movies(id, playlist_id, category_id, name, stream_url) VALUES (?, ?, ?, 'Film', 'http://x')").run(`${playlist}:mv`, playlist, `${playlist}:cat`);
  db.prepare("INSERT INTO series(id, playlist_id, name) VALUES (?, ?, 'Série')").run(`${playlist}:sr`, playlist);
  db.prepare("INSERT INTO episodes(id, series_id, season_number, episode_number, name, stream_url) VALUES (?, ?, 1, 1, 'Ep', 'http://x')").run(`${playlist}:ep`, `${playlist}:sr`);
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'nexus-sources-'));
  file = join(directory, 'nexus.db');
  main = new DatabaseSync(file, { enableForeignKeyConstraints: false });
  main.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  for (let version = 1; version <= migrations.DATABASE_VERSION; version++) main.exec((migrations as unknown as Record<string, string>)[`migrationV${version}`]!);
  mockDatabase = coordinateDatabaseWrites(connection(main) as never, async () => connection(openWithoutForeignKeys()) as never);
  // Like the app's batch writer: its own connection, with the main connection's PRAGMAs.
  mockBatchWriter = async () => {
    const writer = connection(openWithoutForeignKeys());
    await writer.execAsync('PRAGMA foreign_keys = ON');
    return { transaction: (task: (db: unknown) => Promise<void>) => writer.withTransactionAsync(() => task(writer)), close: writer.closeAsync };
  };
});
afterEach(() => { main.close(); rmSync(directory, { recursive: true, force: true }); });

describe('removing a source', () => {
  it('removes its channels, titles and episodes, and keeps the other sources', async () => {
    seed(main, 'gone');
    seed(main, 'kept');
    // More titles than one batch deletes.
    const insert = main.prepare("INSERT INTO movies(id, playlist_id, name, stream_url) VALUES (?, 'gone', 'Film', 'http://x')");
    for (let index = 0; index < 2500; index++) insert.run(`gone:mv${index}`);
    const progress = main.prepare("INSERT INTO watch_progress(media_id, media_kind, position_seconds, duration_seconds, updated_at) VALUES (?, ?, 60, 600, '2026-12-04')");
    for (const source of ['gone', 'kept']) { progress.run(`${source}:mv`, 'movie'); progress.run(`${source}:ep`, 'episode'); }
    const repository = new SQLitePlaylistRepository();
    await repository.remove('gone');
    expect(main.prepare('SELECT media_id FROM watch_progress ORDER BY media_id').all().map((row) => (row as { media_id: string }).media_id)).toEqual(['kept:ep', 'kept:mv']);
    // Hidden at once, its address free for a new source.
    expect((await repository.list()).map((source) => source.id)).toEqual(['kept']);
    expect(await repository.findById('gone')).toBeNull();
    await finishSourceRemovals();

    expect(count("playlists WHERE id = 'gone'")).toBe(0);
    for (const table of ['channels', 'movies', 'series', 'episodes', 'categories']) {
      expect(count(`${table} WHERE id LIKE 'gone:%'`)).toBe(0);
      expect(count(`${table} WHERE id LIKE 'kept:%'`)).toBe(1);
    }
    expect(main.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('deletes the catalog identities only the removed source used, and keeps what the user marked', async () => {
    seed(main, 'gone');
    seed(main, 'kept');
    const identity = main.prepare("INSERT INTO canonical_contents(id, kind, title, search_key, parent_id, metadata_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '{}', 'unresolved', '', '')");
    const source = main.prepare("INSERT INTO aggregation_sources(id, playlist_id, origin_kind, origin_id, legacy_kind, legacy_id, canonical_id, raw_json, normalized_json, decision_json, fingerprint) VALUES (?, ?, 'movie', ?, 'movie', ?, ?, '{}', '{}', '{}', '')");
    const link = (id: string, playlist: string, canonical: string) => source.run(id, playlist, id, id, canonical);
    identity.run('only-gone', 'movie', 'Film', 'film', null); link('s1', 'gone', 'only-gone');
    identity.run('shared', 'movie', 'Film', 'film', null); link('s2', 'gone', 'shared'); link('s3', 'kept', 'shared');
    identity.run('favorite', 'movie', 'Fav', 'fav', null); link('s4', 'gone', 'favorite');
    identity.run('corrected', 'movie', 'Fixed', 'fixed', null); link('s5', 'gone', 'corrected');
    // An M3U series has no source of its own: it stays while one of its episodes does.
    identity.run('series-kept', 'series', 'Série', 'serie', null); identity.run('episode-kept', 'episode', 'Ep', 'ep', 'series-kept'); link('s6', 'kept', 'episode-kept');
    identity.run('series-gone', 'series', 'Old', 'old', null); identity.run('episode-gone', 'episode', 'Ep', 'ep', 'series-gone'); link('s7', 'gone', 'episode-gone');
    main.exec(`INSERT INTO canonical_user_state(canonical_id, is_favorite) VALUES ('favorite', 1), ('only-gone', 0);
      INSERT INTO canonical_overrides(canonical_id, value_json) VALUES ('corrected', '{"title":"Fixed"}');
      INSERT INTO canonical_categories(id, label_fr, label_en, axis) VALUES ('other', 'Autres', 'Other', 'genre');
      INSERT INTO canonical_assignments(canonical_id, category_id, origin, confidence) VALUES ('only-gone', 'other', 'folder', 60), ('shared', 'other', 'folder', 60);
      INSERT INTO search_documents(canonical_id, search_key, terms) VALUES ('only-gone', 'film', 'film'), ('shared', 'film', 'film');
      INSERT INTO search_terms(term, search_key, canonical_id) VALUES ('film', 'film', 'only-gone'), ('film', 'film', 'shared');`);

    await new SQLitePlaylistRepository().remove('gone');
    await finishSourceRemovals();

    const ids = (sql: string) => main.prepare(sql).all().map((row) => Object.values(row as object)[0]);
    expect(ids('SELECT id FROM canonical_contents ORDER BY id')).toEqual(['corrected', 'episode-kept', 'favorite', 'series-kept', 'shared']);
    expect(ids('SELECT canonical_id FROM search_terms')).toEqual(['shared']);
    expect(ids('SELECT canonical_id FROM search_documents')).toEqual(['shared']);
    expect(ids('SELECT canonical_id FROM canonical_assignments')).toEqual(['shared']);
    expect(ids('SELECT task FROM pending_cleanups')).toEqual([]);
    expect(main.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('finishes a removal interrupted by the app closing', async () => {
    seed(main, 'gone');
    main.exec("UPDATE playlists SET sync_status = 'deleting' WHERE id = 'gone'");
    await finishSourceRemovals();
    for (const table of ['playlists', 'channels', 'movies', 'series', 'episodes', 'categories']) expect(count(`${table} WHERE id LIKE 'gone%'`)).toBe(0);
  });

  it('finds the catalog sources of each deleted channel through an index', () => {
    // A full scan per channel made deleting a large source take minutes.
    const trigger = (main.prepare("SELECT sql FROM sqlite_master WHERE name = 'aggregation_channel_delete'").get() as { sql: string }).sql;
    const update = /UPDATE[\s\S]*?(?=;\s*END)/.exec(trigger)![0].replace(/OLD\.\w+/g, '?');
    const plan = (main.prepare(`EXPLAIN QUERY PLAN ${update}`).all() as { detail: string }[]).map((row) => row.detail).join(' / ');
    expect(plan).toMatch(/SEARCH aggregation_sources USING (COVERING )?INDEX/);
  });

  it('cleans what earlier removals left behind', async () => {
    seed(main, 'gone');
    seed(main, 'kept');
    // What a removal on a connection without foreign keys did.
    const old = openWithoutForeignKeys();
    old.exec("DELETE FROM playlists WHERE id = 'gone'; DELETE FROM categories WHERE id = 'kept:cat';");
    old.close();
    expect(count("movies WHERE id LIKE 'gone:%'")).toBe(1);

    expect(await purgeOrphanRows(connection(main) as unknown as Parameters<typeof purgeOrphanRows>[0])).toBeGreaterThan(0);
    for (const table of ['channels', 'movies', 'series', 'episodes', 'categories']) expect(count(`${table} WHERE id LIKE 'gone:%'`)).toBe(0);
    // `ON DELETE SET NULL`: the kept title stays, without its deleted folder.
    expect(main.prepare("SELECT category_id FROM movies WHERE id = 'kept:mv'").get()).toEqual({ category_id: null });
    expect(count("episodes WHERE id = 'kept:ep'")).toBe(1);
    expect(main.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(await purgeOrphanRows(connection(main) as unknown as Parameters<typeof purgeOrphanRows>[0])).toBe(0);
  });
});
