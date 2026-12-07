import * as migrations from '../storage/migrations';
import { aggregationRepository } from '../repositories/AggregationRepository';

type Sqlite = { exec(sql: string): void; close(): void; prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown; run(...params: unknown[]): { changes: number | bigint } } };
/* eslint-disable @typescript-eslint/no-require-imports */
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite };
/* eslint-enable @typescript-eslint/no-require-imports */

let db: Sqlite;
let mockDatabase: unknown;
let mockAdultAllowed = false;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../storage/catalogParental', () => ({ catalogParental: { allowed: () => mockAdultAllowed } }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));

const stamp = '2026-12-01T00:00:00Z';
const run = (sql: string, ...params: unknown[]) => db.prepare(sql).run(...params);
function episode(id: string, season: number, number: number, name: string, displayName: string | null = null) {
  run('INSERT INTO episodes(id, series_id, season_number, episode_number, name, display_name, stream_url) VALUES (?, ?, ?, ?, ?, ?, ?)', id, 'series', season, number, name, displayName ?? '', `xtream://series/${id}.mkv`);
}
function classify(legacyKind: 'series' | 'episode', legacyId: string, canonicalId: string, extra: { available?: number; adult?: number; parent?: string } = {}) {
  run("INSERT OR IGNORE INTO canonical_contents(id, kind, title, search_key, metadata_json, status, adult, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, '{}', 'unverified', ?, ?, ?, ?)",
    canonicalId, legacyKind, canonicalId, canonicalId, extra.adult ?? 0, extra.parent ?? null, stamp, stamp);
  run("INSERT INTO aggregation_sources(id, playlist_id, origin_kind, origin_id, legacy_kind, legacy_id, canonical_id, available, raw_json, normalized_json, decision_json, fingerprint) VALUES (?, 'p', ?, ?, ?, ?, ?, ?, '{}', '{}', '{}', '')",
    `s:${legacyId}`, legacyKind, legacyId, legacyKind, legacyId, canonicalId, extra.available ?? 1);
}
const names = (rows: { name: string }[]) => rows.map((row) => row.name);

beforeEach(() => {
  mockAdultAllowed = false;
  db = new DatabaseSync(':memory:');
  for (let version = 1; version <= migrations.DATABASE_VERSION; version++) db.exec((migrations as unknown as Record<string, string>)[`migrationV${version}`]!);
  run("INSERT INTO playlists(id, name, source_kind, created_at, updated_at) VALUES ('p', 'p', 'xtream', 'now', 'now')");
  run("INSERT INTO categories(id, playlist_id, name, kind) VALUES ('drama', 'p', 'Séries | Drame', 'series'), ('adult', 'p', 'ADULTES 18+', 'series')");
  run("INSERT INTO series(id, playlist_id, category_id, name) VALUES ('series', 'p', 'drama', 'La série')");
  mockDatabase = {
    execAsync: async (sql: string) => db.exec(sql),
    runAsync: async (sql: string, ...params: unknown[]) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    getAllAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).all(...params),
    getFirstAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) ?? null,
  };
});
afterEach(() => db.close());

describe('episodes of a series opened for the first time', () => {
  it('are listed as soon as they are downloaded, before the classification takes them in', async () => {
    episode('e2', 1, 2, 'S01E02', 'Épisode 2');
    episode('e1', 1, 1, 'S01E01', 'Épisode 1');
    episode('e3', 2, 1, 'S02E01');
    const rows = await aggregationRepository.episodes('series');
    expect(names(rows)).toEqual(['Épisode 1', 'Épisode 2', 'S02E01']);
    expect(rows[0]).toEqual({ id: 'e1', season_number: 1, episode_number: 1, name: 'Épisode 1', duration_seconds: null });
  });

  it('come from the classification once it holds them', async () => {
    episode('e1', 1, 1, 'Raw name');
    classify('series', 'series', 'canon-series');
    classify('episode', 'e1', 'canon-e1', { parent: 'canon-series' });
    run("UPDATE canonical_contents SET title='Classified name', season_number=1, episode_number=1 WHERE id='canon-e1'");
    expect(names(await aggregationRepository.episodes('series'))).toEqual(['Classified name']);
  });

  it('downloaded again are listed until the next classification', async () => {
    // The download writes them anew: their classified copies wait as unavailable.
    episode('e1', 1, 1, 'Again');
    classify('series', 'series', 'canon-series');
    classify('episode', 'e1', 'canon-e1', { parent: 'canon-series', available: 0 });
    expect(names(await aggregationRepository.episodes('series'))).toEqual(['Again']);
  });

  it('never lists an episode the classification holds elsewhere', async () => {
    episode('e1', 1, 1, 'Held elsewhere');
    episode('e2', 1, 2, 'New');
    classify('episode', 'e1', 'canon-e1', { parent: 'other-series' });
    expect(names(await aggregationRepository.episodes('series'))).toEqual(['New']);
  });

  it.each([
    ['its folder is an adult one', () => run("UPDATE series SET category_id='adult' WHERE id='series'")],
    ['the source marks the series adult', () => run("INSERT INTO aggregation_payloads(playlist_id, kind, legacy_id, payload) VALUES ('p', 'series', 'series', '{\"is_adult\":1}')")],
    ['the source marks the episode adult', () => run("INSERT INTO aggregation_payloads(playlist_id, kind, legacy_id, payload) VALUES ('p', 'episode', 'e1', '{\"is_adult\":\"1\"}')")],
    ['the classification found the series adult', () => classify('series', 'series', 'canon-series', { adult: 1 })],
    ['the classification found the episode adult', () => classify('episode', 'e1', 'canon-e1', { adult: 1, available: 0 })],
  ])('stay hidden behind the parental lock when %s', async (_case, mark) => {
    episode('e1', 1, 1, 'Adult');
    mark();
    expect(await aggregationRepository.episodes('series')).toEqual([]);
    mockAdultAllowed = true;
    expect(names(await aggregationRepository.episodes('series'))).toEqual(['Adult']);
  });
});

describe('classification asked for during a pass', () => {
  it('runs once more after it, to take in what the pass may have given up on', async () => {
    const repository = aggregationRepository as unknown as { rebuild: () => Promise<unknown>; indexSearch: () => void };
    const passes: ((value: unknown) => void)[] = [];
    const rebuild = jest.spyOn(repository, 'rebuild').mockImplementation(() => new Promise((resolve) => { passes.push(resolve); }));
    const index = jest.spyOn(repository, 'indexSearch').mockImplementation(() => undefined);
    try {
      const first = aggregationRepository.ensure();
      const during = aggregationRepository.ensure();
      expect(rebuild).toHaveBeenCalledTimes(1);
      passes[0]!({ processed: 0, stages: {} });
      await Promise.all([first, during]);
      await new Promise<void>((resolve) => setImmediate(() => resolve()));
      expect(rebuild).toHaveBeenCalledTimes(2);
      passes[1]!({ processed: 0, stages: {} });
      await new Promise<void>((resolve) => setImmediate(() => resolve()));
      // Nobody asked during the second pass: no third one.
      expect(rebuild).toHaveBeenCalledTimes(2);
    } finally { rebuild.mockRestore(); index.mockRestore(); }
  });
});
