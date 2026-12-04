import * as migrations from '../storage/migrations';
import { coordinateDatabaseWrites } from '../storage/databaseWrites';
import { purgeOrphanRows } from '../storage/orphanRows';
import { SQLitePlaylistRepository } from '../repositories/SQLitePlaylistRepository';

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
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));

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
});
afterEach(() => { main.close(); rmSync(directory, { recursive: true, force: true }); });

describe('removing a source', () => {
  it('removes its channels, titles and episodes, and keeps the other sources', async () => {
    seed(main, 'gone');
    seed(main, 'kept');
    await new SQLitePlaylistRepository().remove('gone');

    for (const table of ['channels', 'movies', 'series', 'episodes', 'categories']) {
      expect(count(`${table} WHERE id LIKE 'gone:%'`)).toBe(0);
      expect(count(`${table} WHERE id LIKE 'kept:%'`)).toBe(1);
    }
    expect(main.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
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
