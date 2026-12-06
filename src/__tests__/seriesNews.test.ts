import * as migrations from '../storage/migrations';
import { coordinateDatabaseWrites } from '../storage/databaseWrites';
import { seriesToReadAgain, syncXtreamCatalog } from '../repositories/XtreamSyncRepository';
import { WatchProgressRepository } from '../repositories/WatchProgressRepository';
import { episodesAfter } from '../services/seriesNews';
import type { XtreamCatalog, XtreamEpisode } from '../services/xtreamClient';
import { xtreamId } from '../utils/ids';

type Sqlite = { exec(sql: string): void; close(): void; prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown; run(...params: unknown[]): { changes: number | bigint } } };
/* eslint-disable @typescript-eslint/no-require-imports */
const { mkdtempSync, rmSync } = require('node:fs') as { mkdtempSync(prefix: string): string; rmSync(path: string, options: { recursive: boolean; force: boolean }): void };
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...parts: string[]): string };
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string, options?: { enableForeignKeyConstraints?: boolean }) => Sqlite };
/* eslint-enable @typescript-eslint/no-require-imports */

const connection = (db: Sqlite) => ({
  execAsync: async (sql: string) => db.exec(sql),
  runAsync: async (sql: string, ...params: unknown[]) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
  getAllAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).all(...params),
  getFirstAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) ?? null,
  prepareAsync: async (sql: string) => { const statement = db.prepare(sql); return { executeAsync: async (...params: unknown[]) => statement.run(...params), finalizeAsync: async () => undefined }; },
  withTransactionAsync: async (task: () => Promise<void>) => {
    db.exec('BEGIN');
    try { await task(); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; }
  },
  closeAsync: async () => db.close(),
});

let directory: string;
let main: Sqlite;
let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));

const SERIES = xtreamId('series', 'p:9');
const episode = (id: string, season: number, number: number): XtreamEpisode => ({ id, season, episode: number, name: `Épisode ${number}`, extension: 'mkv', durationSeconds: 2400 });
const listing = (series: XtreamCatalog['series'] = [{ series_id: 9, name: 'La série', category_id: '3' }]): XtreamCatalog => ({
  liveCategories: [], liveStreams: [], vodCategories: [], vodStreams: [], seriesCategories: [{ category_id: '3', category_name: 'Séries' }], series,
});
const sync = (items: XtreamEpisode[]) => syncXtreamCatalog('p', listing(), new Map([[SERIES, items]]));
const finished = (episodeId: string, daysAgo: number) => main.prepare("INSERT INTO watch_history(media_id, media_kind, watched_at, max_position, duration, completed, plays) VALUES (?, 'episode', ?, 2400, 2400, 1, 1)")
  .run(xtreamId('episode', `${SERIES}:${episodeId}`), new Date(Date.now() - daysAgo * 86_400_000).toISOString());
const news = () => main.prepare('SELECT season, episode, count FROM series_news WHERE series_id = ?').get(SERIES);

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'nexus-news-'));
  const file = join(directory, 'nexus.db');
  const open = () => new DatabaseSync(file, { enableForeignKeyConstraints: false });
  main = open();
  main.exec('PRAGMA journal_mode = WAL;');
  for (let version = 1; version <= migrations.DATABASE_VERSION; version++) main.exec((migrations as unknown as Record<string, string>)[`migrationV${version}`]!);
  mockDatabase = coordinateDatabaseWrites(connection(main) as never, async () => connection(open()) as never);
  main.prepare("INSERT INTO playlists(id, name, source_kind, sync_status, created_at, updated_at) VALUES ('p', 'p', 'xtream', 'ready', 'now', 'now')").run();
});
afterEach(() => { main.close(); rmSync(directory, { recursive: true, force: true }); });

describe('new episodes of a followed series', () => {
  it('are the episodes after the last one known, never a copy uploaded again or a gap filled', () => {
    const known = [{ season: 1, episode: 1 }, { season: 1, episode: 3 }];
    expect(episodesAfter(known, [...known, { season: 1, episode: 2 }, { season: 1, episode: 4 }, { season: 2, episode: 1 }])).toEqual({ season: 1, episode: 4, count: 2 });
    expect(episodesAfter(known, [...known, { season: 1, episode: 3 }])).toBeNull();
    // The first read of a series brings no news.
    expect(episodesAfter([], known)).toBeNull();
  });

  it('come back first in Continue watching after a sync, even for a series finished long ago', async () => {
    await sync([episode('1', 1, 1), episode('2', 1, 2)]);
    expect(news()).toBeUndefined();
    finished('2', 90);
    const progress = new WatchProgressRepository();
    await expect(progress.continueWatching()).resolves.toEqual([]);

    await sync([episode('1', 1, 1), episode('2', 1, 2), episode('3', 1, 3), episode('4', 1, 4)]);
    expect(news()).toEqual({ season: 1, episode: 3, count: 2 });
    const [item, ...rest] = await progress.continueWatching();
    expect(rest).toEqual([]);
    expect(item).toMatchObject({ mediaId: xtreamId('episode', `${SERIES}:3`), upNext: true, newEpisode: true });

    // The new episode watched: the next one is new as well; an episode uploaded again adds nothing.
    finished('3', 0);
    await sync([episode('1', 1, 1), episode('2b', 1, 2), episode('3', 1, 3), episode('4', 1, 4)]);
    expect(news()).toEqual({ season: 1, episode: 3, count: 2 });
    await expect(progress.continueWatching()).resolves.toMatchObject([{ mediaId: xtreamId('episode', `${SERIES}:4`), newEpisode: true }]);
  });

  it('are not shown for an older episode the series was missing', async () => {
    await sync([episode('1', 1, 1), episode('3', 1, 3)]);
    finished('1', 1);
    await sync([episode('1', 1, 1), episode('2', 1, 2), episode('3', 1, 3)]);
    expect(news()).toBeUndefined();
    const [item] = await new WatchProgressRepository().continueWatching();
    expect(item).toMatchObject({ mediaId: xtreamId('episode', `${SERIES}:2`), upNext: true });
    expect(item?.newEpisode).toBeUndefined();
  });

  it('are looked for again only in series whose date moved in the list or that the viewer watched', async () => {
    const other = xtreamId('series', 'p:10');
    const dated = (lastModified: string) => [{ series_id: 9, name: 'La série', category_id: '3', last_modified: lastModified }, { series_id: 10, name: 'Une autre', category_id: '3', last_modified: '1700000000' }];
    await syncXtreamCatalog('p', listing(dated('1700000000')), new Map([[SERIES, [episode('1', 1, 1)]], [other, [episode('a', 1, 1)]]]));
    const episodes = (series: string) => (main.prepare('SELECT id FROM episodes WHERE series_id = ? ORDER BY id').all(series) as { id: string }[]).map((row) => row.id);
    const reread = async (series: XtreamCatalog['series'] = dated('1700000000')) => (await seriesToReadAgain('p', listing(series))).map((item) => item.id);

    await expect(reread()).resolves.toEqual([]);
    // A refresh that read no series keeps every episode read before.
    await syncXtreamCatalog('p', listing(dated('1700000000')), new Map());
    expect(episodes(SERIES)).toHaveLength(1);
    expect(episodes(other)).toHaveLength(1);
    // A new date in the list, or no date at all: read again.
    await expect(reread(dated('1800000000'))).resolves.toEqual([SERIES]);
    await expect(reread([{ series_id: 9, name: 'La série', category_id: '3' }])).resolves.toEqual([SERIES]);
    // Watched, however long ago: read again for its new episodes.
    finished('1', 400);
    await expect(reread()).resolves.toEqual([SERIES]);
    // A series gone from the list is not read, and loses its episodes.
    await expect(reread(dated('1700000000').slice(1))).resolves.toEqual([]);
    await syncXtreamCatalog('p', listing(dated('1700000000').slice(1)), new Map());
    expect(episodes(SERIES)).toEqual([]);
    expect(episodes(other)).toHaveLength(1);
  });
});
