import { coordinateDatabaseWrites } from '../storage/databaseWrites';
import { movieDetails } from '../repositories/movieDetails';
import { syncXtreamCatalog } from '../repositories/XtreamSyncRepository';
import type { XtreamVodInfo } from '../services/xtreamClient';
import { xtreamId } from '../utils/ids';
import { migrate, openSqlite, sqliteConnection, type Sqlite } from '../testSupport/sqliteConnection';

/* eslint-disable @typescript-eslint/no-require-imports */
const { mkdtempSync, rmSync } = require('node:fs') as { mkdtempSync(prefix: string): string; rmSync(path: string, options: { recursive: boolean; force: boolean }): void };
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...parts: string[]): string };
/* eslint-enable @typescript-eslint/no-require-imports */

// The app's connections on a real SQLite file, with prepared statements for the sync.
// `nativeCalls` counts what crosses to SQLite: on a TV each call costs about a millisecond.
let nativeCalls = 0;
const connection = (db: Sqlite) => sqliteConnection(db, () => { nativeCalls++; });

let directory: string;
let main: Sqlite;
let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));

const clock = (table: string) => Number((main.prepare(`SELECT value FROM ${table} WHERE id = 1`).get() as { value: number }).value);
const clocks = () => ({ aggregation: clock('catalog_revision'), rows: clock('vod_catalog_revision'), presentation: clock('aggregation_presentation_clock') });
const movie = (id: string) => main.prepare('SELECT genre, plot, cast_names AS cast, director, duration_seconds AS duration, rating FROM movies WHERE id = ?').get(id) as Record<string, unknown>;
const info = (extra: Partial<XtreamVodInfo> = {}): XtreamVodInfo => ({ genre: 'Drame', plot: 'Résumé', rating: 7.5, year: 2020, backdropUrl: null, cast: 'A, B', director: 'C', durationSeconds: 6000, ...extra });

function addMovie(id: string, extra: { playlist?: string; category?: string; addedAt?: string; genre?: string | null; plot?: string | null } = {}) {
  main.prepare('INSERT INTO movies(id, playlist_id, category_id, name, stream_url, added_at, genre, plot) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, extra.playlist ?? 'p', extra.category ?? 'p:films', id, `xtream://movie/${id.replace(/\D/g, '') || '1'}.mkv`, extra.addedAt ?? '1700000000', extra.genre ?? null, extra.plot ?? null);
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'nexus-details-'));
  const file = join(directory, 'nexus.db');
  const open = () => openSqlite(file);
  main = open();
  main.exec('PRAGMA journal_mode = WAL;');
  migrate(main);
  mockDatabase = coordinateDatabaseWrites(connection(main) as never, async () => connection(open()) as never);
  for (const [id, status] of [['p', 'ready'], ['gone', 'deleting']]) {
    main.prepare("INSERT INTO playlists(id, name, source_kind, sync_status, created_at, updated_at) VALUES (?, ?, 'xtream', ?, 'now', 'now')").run(id, id, status);
  }
  main.prepare("INSERT INTO categories(id, playlist_id, name, kind) VALUES ('p:films', 'p', 'Films', 'movie'), ('p:adult', 'p', 'XXX Adult', 'movie'), ('gone:films', 'gone', 'Films', 'movie')").run();
});
afterEach(() => { main.close(); rmSync(directory, { recursive: true, force: true }); });

describe('movie details read in the background', () => {
  it('are saved for many movies without moving the catalog revisions, then published once', async () => {
    addMovie('m1'); addMovie('m2'); addMovie('m3');
    const before = clocks();
    const saved = await movieDetails.save([{ movieId: 'm1', info: info() }, { movieId: 'm2', info: null }]);
    expect(saved.map((entry) => entry.movieId)).toEqual(['m1', 'm2']);
    // Saving started no aggregation pass and rebuilt no catalog rows.
    expect(clocks()).toEqual(before);
    expect(movie('m1')).toEqual({ genre: 'Drame', plot: 'Résumé', cast: 'A, B', director: 'C', duration: 6000, rating: 7.5 });
    // Read, the provider had nothing: never asked again.
    expect(movie('m2')).toMatchObject({ genre: '', plot: null });
    expect(main.prepare('SELECT (SELECT active FROM vod_enrichment) + (SELECT active FROM aggregation_bulk) AS active').get()).toEqual({ active: 0 });

    await expect(movieDetails.publish(true)).resolves.toBe(true);
    expect(clocks()).toEqual({ aggregation: before.aggregation, rows: before.rows + 1, presentation: before.presentation + 1 });
    await expect(movieDetails.publish(true)).resolves.toBe(false);
  });

  it('publishes on its own every ten minutes at most', async () => {
    addMovie('m1');
    await movieDetails.save([{ movieId: 'm1', info: info() }]);
    await expect(movieDetails.publish()).resolves.toBe(false);
    const now = Date.now();
    const spy = jest.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000);
    try { await expect(movieDetails.publish()).resolves.toBe(true); } finally { spy.mockRestore(); }
  });

  it('are counted in the database until shown, so a closed app does not forget them', async () => {
    addMovie('m1'); addMovie('m2');
    const pending = () => (main.prepare('SELECT pending FROM vod_enrichment').get() as { pending: number }).pending;
    await movieDetails.save([{ movieId: 'm1', info: info() }, { movieId: 'm2', info: null }]);
    expect(pending()).toBe(2);
    // Saved again (already read): nothing more to show.
    await movieDetails.save([{ movieId: 'm1', info: info() }]);
    expect(pending()).toBe(2);
    // Published by the test before at a later time: two minutes after it, the rows can move again.
    const later = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 15 * 60_000);
    try {
      await expect(movieDetails.publish(true)).resolves.toBe(true);
      expect(pending()).toBe(0);
    } finally { later.mockRestore(); }
  });

  it('moves the rows once every two minutes at most when nothing is left to read', async () => {
    addMovie('m1'); addMovie('m2');
    const now = Date.now() + 30 * 60_000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await movieDetails.save([{ movieId: 'm1', info: info() }]);
      await expect(movieDetails.publish(true)).resolves.toBe(true);
      await movieDetails.save([{ movieId: 'm2', info: info() }]);
      clock.mockReturnValue(now + 60_000);
      await expect(movieDetails.publish(true)).resolves.toBe(false);
      await expect(movieDetails.unshown()).resolves.toBe(1);
      clock.mockReturnValue(now + 2 * 60_000);
      await expect(movieDetails.publish(true)).resolves.toBe(true);
    } finally { clock.mockRestore(); }
  });

  it('writes a movie once and keeps a plot the list already gave', async () => {
    addMovie('m1', { plot: 'Plot of the list' });
    const heard: string[] = [];
    const unsubscribe = movieDetails.subscribe((saved) => heard.push(...saved.map((entry) => entry.movieId)));
    await movieDetails.save([{ movieId: 'm1', info: info() }]);
    expect(movie('m1')).toMatchObject({ genre: 'Drame', plot: 'Plot of the list' });
    await expect(movieDetails.save([{ movieId: 'm1', info: info({ genre: 'Comédie' }) }])).resolves.toEqual([]);
    expect(movie('m1')).toMatchObject({ genre: 'Drame' });
    unsubscribe();
    expect(heard).toEqual(['m1']);
    await movieDetails.publish(true);
  });

  it('lists the movies never read, newest first, without removed sources or adult folders', async () => {
    addMovie('m1', { addedAt: '1700000000' });
    addMovie('m2', { addedAt: '1800000000' });
    addMovie('m3', { addedAt: '1750000000', genre: '' });
    addMovie('m4', { category: 'p:adult', addedAt: '1900000000' });
    addMovie('m5', { playlist: 'gone', category: 'gone:films', addedAt: '1900000000' });
    main.prepare("INSERT INTO movies(id, playlist_id, category_id, name, stream_url, added_at) VALUES ('m6', 'p', 'p:films', 'M3U', 'http://x/m6.mkv', '1900000000')").run();
    await expect(movieDetails.pending(10)).resolves.toEqual(['m2', 'm1']);
    await expect(movieDetails.pending(10, ['m2'])).resolves.toEqual(['m1']);
  });

  it('survive the next sync when the provider list leaves them out', async () => {
    const catalog = { liveCategories: [], liveStreams: [], seriesCategories: [], series: [], vodCategories: [{ category_id: '1', category_name: 'Films' }],
      vodStreams: [{ stream_id: 7, name: 'Film', category_id: '1', container_extension: 'mkv', added: '1700000000' }] };
    await syncXtreamCatalog('p', catalog, new Map());
    const id = xtreamId('movie', 'p:7');
    await movieDetails.save([{ movieId: id, info: info() }]);
    await movieDetails.publish(true);
    const report = await syncXtreamCatalog('p', catalog, new Map());
    expect(report.movies).toMatchObject({ modified: 0, unchanged: 1 });
    expect(movie(id)).toMatchObject({ genre: 'Drame', plot: 'Résumé' });
    // A real change of the list is still written, and the details stay.
    const renamed = await syncXtreamCatalog('p', { ...catalog, vodStreams: [{ ...catalog.vodStreams[0]!, name: 'Film (2020)' }] }, new Map());
    expect(renamed.movies).toMatchObject({ modified: 1 });
    expect(movie(id)).toMatchObject({ genre: 'Drame', plot: 'Résumé' });
  });
});

it('counts as modified only the channels whose entry changed, not those the provider renumbered', async () => {
  const live = (num: number, id: number, name: string) => ({ num, stream_id: id, name, category_id: '1', epg_channel_id: null, stream_icon: null });
  const catalog = (liveStreams: ReturnType<typeof live>[]) => ({ liveCategories: [{ category_id: '1', category_name: 'FR' }], liveStreams, seriesCategories: [], series: [], vodCategories: [], vodStreams: [] });
  await syncXtreamCatalog('p', catalog([live(1, 10, 'TF1'), live(2, 11, 'France 2'), live(3, 12, 'France 3')]) as never, new Map());
  // France 2 removed upstream: France 3 becomes number 2.
  const report = await syncXtreamCatalog('p', catalog([live(1, 10, 'TF1'), live(2, 12, 'France 3')]) as never, new Map());
  expect(report.channels).toMatchObject({ added: 0, modified: 0, removed: 1, unchanged: 2 });
  expect(main.prepare('SELECT provider_order AS position FROM channels WHERE id = ?').get(xtreamId('channel', 'p:live:12'))).toEqual({ position: 2 });
});

it('refreshes thousands of titles in a few dozen native calls, with the same rows as before', async () => {
  const live = (num: number, id: number, name: string) => ({ num, stream_id: id, name, category_id: '1', epg_channel_id: null, stream_icon: null });
  const film = (id: number, name: string) => ({ stream_id: id, name, category_id: '2', container_extension: 'mkv', added: '1700000000' });
  const catalog = (liveStreams: ReturnType<typeof live>[], vodStreams: ReturnType<typeof film>[]) => ({ liveCategories: [{ category_id: '1', category_name: 'FR' }], liveStreams,
    seriesCategories: [], series: [], vodCategories: [{ category_id: '2', category_name: 'Films' }], vodStreams });
  const channels = Array.from({ length: 3000 }, (_, index) => live(index + 1, 1000 + index, `Chaîne ${index}`));
  const films = Array.from({ length: 3000 }, (_, index) => film(5000 + index, `Film ${index}`));
  await syncXtreamCatalog('p', catalog(channels, films) as never, new Map());
  // The next day: one channel renamed, one gone (the next ones renumbered), one new film.
  const next = channels.filter((_, index) => index !== 2).map((item, index) => ({ ...item, num: index + 1, name: index === 0 ? 'Chaîne zéro' : item.name }));
  nativeCalls = 0;
  const report = await syncXtreamCatalog('p', catalog(next, [...films, film(9999, 'Nouveau')]) as never, new Map());
  expect(nativeCalls).toBeLessThan(60);
  expect(report.channels).toMatchObject({ added: 0, modified: 1, removed: 1, unchanged: 2998 });
  expect(report.movies).toMatchObject({ added: 1, unchanged: 3000 });
  const channel = (stream: number) => main.prepare('SELECT name, display_name AS displayName, provider_order AS position FROM channels WHERE id = ?').get(xtreamId('channel', `p:live:${stream}`));
  expect(channel(1000)).toEqual({ name: 'Chaîne zéro', displayName: 'Chaîne zéro', position: 1 });
  expect(channel(1002)).toBeUndefined();
  expect(channel(1003)).toMatchObject({ position: 3 });
  expect(main.prepare('SELECT COUNT(*) AS n FROM channels').get()).toEqual({ n: 2999 });
  expect(main.prepare('SELECT COUNT(*) AS n FROM movies').get()).toEqual({ n: 3001 });
  // The provider's own entry is kept up to date even when the list shows no change (its number here).
  const payload = main.prepare("SELECT json_extract(payload, '$.num') AS num FROM aggregation_payloads WHERE legacy_id = ?").get(xtreamId('channel', 'p:live:1003'));
  expect(payload).toEqual({ num: 3 });
});

describe('a refresh writes only what would change', () => {
  const live = (num: number, id: number, name: string, extra: Record<string, unknown> = {}) => ({ num, stream_id: id, name, category_id: '1', epg_channel_id: null, stream_icon: null, ...extra });
  const catalog = (liveStreams: ReturnType<typeof live>[]) => ({ liveCategories: [{ category_id: '1', category_name: 'FR' }], liveStreams, seriesCategories: [], series: [], vodCategories: [], vodStreams: [] });
  const list = [live(1, 10, 'TF1'), live(2, 11, 'France 2')];
  const revisions = () => ({ live: clock('live_catalog_revision'), aggregation: clock('aggregation_clock') });
  const payload = (stream: number) => main.prepare('SELECT payload FROM aggregation_payloads WHERE legacy_id = ?').get(xtreamId('channel', `p:live:${stream}`)) as { payload: string };

  it('touches nothing when the list is the same', async () => {
    await syncXtreamCatalog('p', catalog(list) as never, new Map());
    const before = revisions();
    nativeCalls = 0;
    const report = await syncXtreamCatalog('p', catalog(list) as never, new Map());
    expect(report.channels).toMatchObject({ modified: 0, unchanged: 2 });
    expect(revisions()).toEqual(before);
    // The stored rows read once each, the provider's entries left as they were, the playlist's own row.
    expect(nativeCalls).toBeLessThan(15);
  });

  it('writes a provider entry whose fields outside the list changed, and one another writer cleared', async () => {
    await syncXtreamCatalog('p', catalog(list) as never, new Map());
    await syncXtreamCatalog('p', catalog([live(1, 10, 'TF1', { rating: 5 }), list[1]!]) as never, new Map());
    expect(JSON.parse(payload(10).payload)).toMatchObject({ rating: 5 });
    main.prepare("UPDATE aggregation_payloads SET payload = '{}' WHERE legacy_id = ?").run(xtreamId('channel', 'p:live:11'));
    await syncXtreamCatalog('p', catalog([live(1, 10, 'TF1', { rating: 5 }), list[1]!]) as never, new Map());
    expect(JSON.parse(payload(11).payload)).toMatchObject({ name: 'France 2' });
  });

  it('writes again a row whose derived columns follow an older rule', async () => {
    await syncXtreamCatalog('p', catalog(list) as never, new Map());
    main.prepare("UPDATE channels SET display_name = 'tf1 (ancienne règle)', language = NULL WHERE id = ?").run(xtreamId('channel', 'p:live:10'));
    await syncXtreamCatalog('p', catalog(list) as never, new Map());
    expect(main.prepare('SELECT display_name AS displayName FROM channels WHERE id = ?').get(xtreamId('channel', 'p:live:10'))).toEqual({ displayName: 'TF1' });
  });
});
