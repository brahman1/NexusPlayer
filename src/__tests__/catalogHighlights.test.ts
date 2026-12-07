import * as migrations from '../storage/migrations';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { backgroundTurn } from '../services/foregroundWork';

type Sqlite = { exec(sql: string): void; close(): void; prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown; run(...params: unknown[]): { changes: number | bigint } } };
/* eslint-disable @typescript-eslint/no-require-imports */
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite };
/* eslint-enable @typescript-eslint/no-require-imports */

let db: Sqlite;
let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../storage/catalogParental', () => ({ catalogParental: { allowed: () => false } }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));

const DAY = 86_400_000;
const now = Date.now();
const year = new Date(now).getFullYear();
function title(id: string, extra: { addedDaysAgo?: number; rating?: number | null; year?: number; language?: string } = {}) {
  const stamp = '2026-12-01T00:00:00Z';
  db.prepare("INSERT INTO canonical_contents(id, kind, title, search_key, metadata_json, status, created_at, updated_at, release_year) VALUES (?, 'movie', ?, ?, '{}', 'unverified', ?, ?, ?)")
    .run(id, id, id, stamp, stamp, extra.year ?? year - 1);
  db.prepare("INSERT INTO movies(id, playlist_id, name, stream_url, added_at, rating, release_year) VALUES (?, 'p', ?, 'xtream://movie/1.mkv', ?, ?, ?)")
    .run(`m:${id}`, id, extra.addedDaysAgo === undefined ? null : new Date(now - extra.addedDaysAgo * DAY).toISOString(), extra.rating ?? null, extra.year ?? year - 1);
  db.prepare("INSERT INTO aggregation_sources(id, playlist_id, origin_kind, origin_id, legacy_kind, legacy_id, canonical_id, raw_json, normalized_json, decision_json, fingerprint) VALUES (?, 'p', 'movie', ?, 'movie', ?, ?, '{}', ?, '{}', '')")
    .run(`s:${id}`, `m:${id}`, `m:${id}`, id, JSON.stringify(extra.language ? { language: extra.language } : {}));
}

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  for (let version = 1; version <= migrations.DATABASE_VERSION; version++) db.exec((migrations as unknown as Record<string, string>)[`migrationV${version}`]!);
  db.prepare("INSERT INTO playlists(id, name, source_kind, created_at, updated_at) VALUES ('p', 'p', 'xtream', 'now', 'now')").run();
  mockDatabase = {
    execAsync: async (sql: string) => db.exec(sql),
    runAsync: async (sql: string, ...params: unknown[]) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    getAllAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).all(...params),
    getFirstAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) ?? null,
  };
  title('week-old', { addedDaysAgo: 2, rating: 6 });
  title('this-morning', { addedDaysAgo: 0.2, rating: 8.1, language: 'fr' });
  title('last-month', { addedDaysAgo: 20, rating: 8.6 });
  title('future', { addedDaysAgo: -30, rating: 7 });
  title('junk-rating', { addedDaysAgo: 400, rating: 10 });
  title('classic', { addedDaysAgo: 400, rating: 9, year: year - 40 });
  title('french-old', { addedDaysAgo: 300, rating: 5, language: 'fr' });
});
afterEach(() => db.close());

const ids = (items: { id: string }[]) => items.map((item) => item.id.replace('m:', ''));

describe('catalog rows a viewer looks for first', () => {
  it('shows what the provider added lately, the best rated and the latest in the viewer’s language', async () => {
    const overview = await aggregationRepository.catalogOverview('movie', 'fr', 'fr');
    // Fewer than six this week: the month, latest first; a date to come is not an addition.
    expect(overview.added?.days).toBe(30);
    expect(ids(overview.added!.items)).toEqual(['this-morning', 'week-old', 'last-month']);
    // A 10 is a handful of votes; a film of 40 years ago is not in "the last ten years".
    expect(ids(overview.topRated!)).toEqual(['last-month', 'this-morning']);
    expect(overview.inLanguage?.language).toBe('fr');
    expect(ids(overview.inLanguage!.items).sort()).toEqual(['french-old', 'this-morning']);
  });

  it('shows the rows saved for an older catalog at once, then tells the screen when new ones are built', async () => {
    const { subscribeOverviewRebuilt } = jest.requireActual<typeof import('../repositories/AggregationRepository')>('../repositories/AggregationRepository');
    await aggregationRepository.catalogOverview('movie', 'fr', 'fr');
    title('brand-new', { addedDaysAgo: 0.1 });
    db.exec('UPDATE aggregation_presentation_clock SET value = value + 1');
    const rebuilt = new Promise<void>((resolve) => { const stop = subscribeOverviewRebuilt(() => { stop(); resolve(); }); });
    const shown = await aggregationRepository.catalogOverview('movie', 'fr', 'fr');
    expect(ids(shown.added!.items)).not.toContain('brand-new');
    await rebuilt;
    const fresh = await aggregationRepository.catalogOverview('movie', 'fr', 'fr');
    expect(ids(fresh.added!.items)[0]).toBe('brand-new');
  });

  it('lists a whole selection in the order chosen', async () => {
    const page = (filter: Parameters<typeof aggregationRepository.catalogPage>[1]) => aggregationRepository.catalogPage('movie', filter, 0, 48).then((result) => ids(result.items));
    await expect(page({ addedSince: new Date(now - 7 * DAY).toISOString(), sort: 'added' })).resolves.toEqual(['future', 'this-morning', 'week-old']);
    // A ranking down the rating index: the best first, a 10 left out, the last ten years when asked.
    await expect(page({ minRating: 7.5, sort: 'rating' })).resolves.toEqual(['classic', 'last-month', 'this-morning']);
    await expect(page({ minRating: 7.5, minYear: year - 10, sort: 'rating' })).resolves.toEqual(['last-month', 'this-morning']);
    await expect(page({ sort: 'title' })).resolves.toEqual(['classic', 'french-old', 'future', 'junk-rating', 'last-month', 'this-morning', 'week-old']);
  });

  it('shows the rating of another copy when the copy shown has none', async () => {
    // A second copy of `week-old`, listed first and rated 0 (no rating, for a provider): the card keeps the 6 of the other.
    db.prepare("INSERT INTO movies(id, playlist_id, name, stream_url, rating) VALUES ('m:a-copy', 'p', 'week-old', 'xtream://movie/2.mkv', 0)").run();
    db.prepare("INSERT INTO aggregation_sources(id, playlist_id, origin_kind, origin_id, legacy_kind, legacy_id, canonical_id, raw_json, normalized_json, decision_json, fingerprint) VALUES ('a-copy', 'p', 'movie', 'm:a-copy', 'movie', 'm:a-copy', 'week-old', '{}', '{}', '{}', '')").run();
    const { items } = await aggregationRepository.catalogPage('movie', { canonicalIds: ['week-old'] }, 0, 48);
    expect(items).toMatchObject([{ id: 'm:a-copy', rating: 6 }]);
  });
});

describe('the first visit of the Movies screen', () => {
  const assign = (category: string, ...titles: string[]) => {
    db.prepare("INSERT OR IGNORE INTO canonical_categories(id, label_fr, label_en, axis) VALUES (?, ?, ?, 'genre')").run(category, category, category);
    for (const id of titles) db.prepare("INSERT INTO canonical_assignments(canonical_id, category_id, origin, confidence) VALUES (?, ?, 'test', 1)").run(id, category);
  };

  it('reads a small category from its own titles, with the same result', async () => {
    assign('western', 'week-old', 'classic', 'future');
    const page = (categorySize?: number) => aggregationRepository.catalogPage('movie', { categoryId: 'western', categorySize }, 0, 12, false).then((result) => ids(result.items));
    await expect(page(3)).resolves.toEqual(['classic', 'future', 'week-old']);
    await expect(page()).resolves.toEqual(await page(3));
  });

  it('goes before the background work, and is saved even when the catalog moved on meanwhile', async () => {
    assign('drama', 'week-old', 'classic');
    const order: string[] = [];
    const reads = mockDatabase as { getAllAsync: (sql: string, ...params: unknown[]) => Promise<unknown[]> };
    const read = reads.getAllAsync;
    let first = true;
    // The ranking moves the catalog on while the rows are built.
    reads.getAllAsync = async (sql, ...params) => {
      if (first) { first = false; db.exec('UPDATE aggregation_presentation_clock SET value = value + 1'); }
      return read(sql, ...params);
    };
    const overview = aggregationRepository.catalogOverview('movie', 'fr', 'fr').then(() => order.push('rows'));
    // A background loop that pauses now waits for the rows.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await backgroundTurn().then(() => order.push('background'));
    await overview;
    expect(order).toEqual(['rows', 'background']);
    expect(db.prepare("SELECT COUNT(*) AS count FROM catalog_snapshots WHERE cache_key LIKE 'canonical-overview:%'").get()).toEqual({ count: 1 });
  });
});
