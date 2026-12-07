import { migrate, openSqlite, type Sqlite } from '../testSupport/sqliteConnection';
import { aggregationRepository } from '../repositories/AggregationRepository';

let db: Sqlite;
let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../storage/catalogParental', () => ({ catalogParental: { allowed: () => false } }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));

const year = new Date().getFullYear();
let reads: string[] = [];
beforeEach(() => {
  db = openSqlite();
  migrate(db);
  db.exec("INSERT INTO playlists(id, name, source_kind, created_at, updated_at) VALUES ('p', 'p', 'xtream', 'now', 'now')");
  const identity = db.prepare("INSERT INTO canonical_contents(id, kind, title, search_key, metadata_json, status, created_at, updated_at, release_year, adult) VALUES (?, 'movie', ?, ?, '{}', 'unverified', 'now', ?, ?, ?)");
  const movie = db.prepare("INSERT INTO movies(id, playlist_id, name, stream_url) VALUES (?, 'p', ?, 'xtream://movie/1.mkv')");
  const source = db.prepare("INSERT INTO aggregation_sources(id, playlist_id, origin_kind, origin_id, legacy_kind, legacy_id, canonical_id, raw_json, normalized_json, decision_json, fingerprint, available) VALUES (?, 'p', 'movie', ?, 'movie', ?, ?, '{}', '{}', '{}', '', ?)");
  // Many titles of the year with the same import time (a tie the index alone cannot break cheaply in one query).
  for (let index = 0; index < 300; index++) {
    const id = `t${String(index).padStart(3, '0')}`;
    identity.run(id, id, id, '2026-12-01', index < 250 ? year : year - 1 - (index % 5), index === 3 ? 1 : 0);
    movie.run(`m:${id}`, id);
    source.run(`s:${id}`, `m:${id}`, `m:${id}`, id, index === 4 ? 0 : 1);
  }
  identity.run('announced', 'announced', 'announced', '2026-12-01', year + 2, 0);
  movie.run('m:announced', 'announced');
  source.run('s:announced', 'm:announced', 'm:announced', 'announced', 1);
  reads = [];
  const all = (sql: string, ...params: unknown[]) => { reads.push(sql); return db.prepare(sql).all(...params); };
  mockDatabase = {
    execAsync: async (sql: string) => db.exec(sql),
    runAsync: async (sql: string, ...params: unknown[]) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    getAllAsync: async (sql: string, ...params: unknown[]) => all(sql, ...params),
    getFirstAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) ?? null,
  };
});
afterEach(() => db.close());

const plan = (sql: string) => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...new Array((sql.match(/\?/g) ?? []).length).fill('x')) as { detail: string }[]).map((row) => row.detail).join(' | ');

describe('catalog pages', () => {
  it('reads the latest titles in index order, then the cards of that page only', async () => {
    const page = await aggregationRepository.catalogPage('movie', { recent: true }, 0, 20, false);
    // Latest first, adult (t003), unavailable (t004) and announced titles left out.
    expect(page.items.map((item) => item.canonicalId)).toEqual(['t000', 't001', 't002', ...Array.from({ length: 17 }, (_, index) => `t${String(index + 5).padStart(3, '0')}`)]);
    const second = await aggregationRepository.catalogPage('movie', { recent: true }, 20, 5, false);
    expect(second.items.map((item) => item.canonicalId)).toEqual(['t022', 't023', 't024', 't025', 't026']);

    const [order, cards] = reads.slice(0, 2);
    expect(order).toMatch(/^SELECT c\.id FROM canonical_contents c/);
    expect(plan(order!)).toMatch(/COVERING INDEX canonical_kind_recent/);
    expect(plan(order!)).not.toMatch(/TEMP B-TREE/);
    // The cards: by identity, never a walk through the kind's identities.
    expect(plan(cards!)).toMatch(/SEARCH c USING INDEX sqlite_autoindex_canonical_contents_1 \(id=\?\)/);
  });

  it('keeps the total and the alphabetical order', async () => {
    const page = await aggregationRepository.catalogPage('movie', {}, 0, 3, true);
    expect(page.items.map((item) => item.canonicalId)).toEqual(['announced', 't000', 't001']);
    expect(page.total).toBe(299);
  });

  it('suggests from declared tastes among the favorites and the latest titles of the themes', async () => {
    db.exec("INSERT INTO canonical_categories(id, label_fr, label_en, axis) VALUES ('action', 'Action', 'Action', 'genre')");
    // Older action titles (t250…) and one of the year (t010); a favorite without the theme (t290).
    for (const id of ['t010', 't251', 't252', 't260']) db.prepare("INSERT INTO canonical_assignments(canonical_id, category_id, origin, confidence) VALUES (?, 'action', 'rule', 80)").run(id);
    db.exec("INSERT INTO canonical_user_state(canonical_id, is_favorite) VALUES ('t290', 1)");
    db.exec(`UPDATE aggregation_sources SET normalized_json='{"country":"FR"}' WHERE canonical_id IN ('t252','t260')`);
    reads = [];
    const page = await aggregationRepository.catalogPage('movie', { preferredThemes: ['action'], preferredCountries: ['FR'] }, 0, 6, false);
    // Favorite, then the theme (in the country first, latest first), then the latest titles.
    expect(page.items.map((item) => item.canonicalId)).toEqual(['t290', 't260', 't252', 't010', 't251', 't000']);
    // No query ranks the whole catalog: each one reads by index or by identity.
    for (const sql of reads) expect(plan(sql)).not.toMatch(/SCAN c\b/);
  });
});
