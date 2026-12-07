import * as migrations from '../storage/migrations';
import { DiscoveryRepository } from '../repositories/DiscoveryRepository';
import { recommendationRepository } from '../repositories/RecommendationRepository';

type Sqlite = { exec(sql: string): void; close(): void; prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown; run(...params: unknown[]): { changes: number | bigint } } };
/* eslint-disable @typescript-eslint/no-require-imports */
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite };
/* eslint-enable @typescript-eslint/no-require-imports */

let db: Sqlite;
let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../storage/catalogParental', () => ({ catalogParental: { allowed: () => false } }));
jest.mock('../i18n', () => ({ getAppLanguage: () => 'fr' }));

function film(id: string, year: number, extra: { adult?: boolean; available?: boolean; language?: string; category?: string } = {}) {
  db.prepare("INSERT INTO canonical_contents(id, kind, title, search_key, metadata_json, status, created_at, updated_at, release_year, adult) VALUES (?, 'movie', ?, ?, '{}', 'unverified', 'now', 'now', ?, ?)")
    .run(`${id}@${year}`, id, id, year, extra.adult ? 1 : 0);
  db.prepare("INSERT INTO aggregation_sources(id, playlist_id, origin_kind, origin_id, legacy_kind, legacy_id, canonical_id, raw_json, normalized_json, decision_json, fingerprint, available, language) VALUES (?, 'p', 'movie', ?, 'movie', ?, ?, '{}', '{}', '{}', '', ?, ?)")
    .run(`s:${id}@${year}`, `m:${id}@${year}`, `m:${id}@${year}`, `${id}@${year}`, extra.available === false ? 0 : 1, extra.language ?? null);
  if (extra.category) db.prepare("INSERT INTO canonical_assignments(canonical_id, category_id, origin, confidence) VALUES (?, ?, 'name', 80)").run(`${id}@${year}`, extra.category);
}

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  for (let version = 1; version <= migrations.DATABASE_VERSION; version++) db.exec((migrations as unknown as Record<string, string>)[`migrationV${version}`]!);
  db.prepare("INSERT INTO playlists(id, name, source_kind, created_at, updated_at) VALUES ('p', 'p', 'xtream', 'now', 'now')").run();
  db.prepare("INSERT OR REPLACE INTO aggregation_jobs(id, status, has_index) VALUES (1, 'ready', 1)").run();
  db.prepare("INSERT OR IGNORE INTO canonical_categories(id, label_fr, label_en, axis) VALUES ('sports', 'Sports', 'Sports', 'theme')").run();
  mockDatabase = {
    execAsync: async (sql: string) => db.exec(sql),
    runAsync: async (sql: string, ...params: unknown[]) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    getAllAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).all(...params),
    getFirstAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) ?? null,
  };
  for (const [id, year] of [['john wick', 2014], ['john wick 2', 2017], ['john wick chapter 3 parabellum', 2019]] as const) film(id, year, { language: 'en' });
  for (const [id, year] of [['rocky', 1976], ['rocky ii', 1979], ['rocky iii', 1982]] as const) film(id, year, { language: 'fr' });
  // Filed under sports, hidden by the parental filter, or no longer offered by the provider: not shown.
  for (const [id, year] of [['wrestlemania', 2019], ['wrestlemania 2', 2020], ['wrestlemania 3', 2021]] as const) film(id, year, { category: 'sports' });
  for (const [id, year] of [['night saga', 2001], ['night saga 2', 2003], ['night saga 3', 2005]] as const) film(id, year, { adult: true });
  for (const [id, year] of [['lost saga', 2001], ['lost saga 2', 2003], ['lost saga 3', 2005]] as const) film(id, year, { available: false });
  // A remake is not a saga.
  for (const year of [1973, 1991, 2010]) film('robin hood', year);
});
afterEach(() => db.close());

it('finds the sagas of the catalog and opens each at the first film not seen', async () => {
  // The saga in the viewer's language first.
  expect(await recommendationRepository.sagas()).toEqual([{ id: 'rocky@1976', name: 'rocky', films: 3 }, { id: 'john wick@2014', name: 'john wick', films: 3 }]);
  // A saga the viewer started goes first, at its next film.
  db.prepare("INSERT INTO canonical_user_state(canonical_id, is_favorite) VALUES ('john wick@2014', 1)").run();
  expect((await recommendationRepository.sagas()).map((saga) => saga.id)).toEqual(['john wick 2@2017', 'rocky@1976']);
});

it('reads sagas saved before they carried their name again', async () => {
  const sagas = await recommendationRepository.sagas();
  // The list of ids an earlier version saved, under the same stamp.
  expect(Number(db.prepare("UPDATE catalog_snapshots SET payload = ? WHERE cache_key = 'suggestions:sagas'").run(JSON.stringify(sagas.map((saga) => saga.id))).changes)).toBe(1);
  jest.resetModules();
  const { recommendationRepository: fresh } = jest.requireActual<typeof import('../repositories/RecommendationRepository')>('../repositories/RecommendationRepository');
  expect(await fresh.sagas()).toEqual(sagas);
});

it('finds the film each saga card opens by its identity, not by the id of one of its sources', async () => {
  for (const id of ['rocky@1976', 'john wick@2014']) {
    db.prepare("INSERT INTO movies(id, playlist_id, name, stream_url) VALUES (?, 'p', ?, 'xtream://movie/1.mp4')").run(`m:${id}`, id);
  }
  const sagas = await recommendationRepository.sagas();
  const films = await new DiscoveryRepository().moviesByIdentity(sagas.map((saga) => saga.id));
  expect(sagas.map((saga) => films.get(saga.id)?.id)).toEqual(['m:rocky@1976', 'm:john wick@2014']);
  expect(films.get('rocky@1976')?.name).toBe('rocky');
});

it('suggests films, not fight cards, to a viewer of sport, and each title once', async () => {
  for (const id of ['drama', 'action']) db.prepare("INSERT OR IGNORE INTO canonical_categories(id, label_fr, label_en, axis) VALUES (?, ?, ?, 'genre')").run(id, id, id);
  film('ufc 300', 2024, { category: 'sports' });
  db.prepare("INSERT INTO canonical_assignments(canonical_id, category_id, origin, confidence) VALUES ('ufc 300@2024', 'action', 'name', 80)").run();
  film('basketball', 2019, { category: 'drama' });
  film('basketball', 2001, { category: 'drama' });
  film('heat', 1995, { category: 'action' });
  const ids = await recommendationRepository.forYou('movie', { themes: ['sports', 'action', 'drama'], learnFromHistory: false });
  expect(ids).not.toContain('ufc 300@2024');
  expect(ids.filter((id) => id.startsWith('basketball@'))).toHaveLength(1);
  expect(ids).toContain('heat@1995');
});

it('puts forward the latest titles released, not those announced for next year', async () => {
  const year = new Date().getFullYear();
  film('avatar 5', year + 1);
  film('dune', year);
  const { aggregationRepository } = jest.requireActual<typeof import('../repositories/AggregationRepository')>('../repositories/AggregationRepository');
  const latest = (await aggregationRepository.catalogPage('movie', { recent: true }, 0, 5, false)).items.map((item) => item.canonicalId);
  expect(latest[0]).toBe(`dune@${year}`);
  expect(latest).not.toContain(`avatar 5@${year + 1}`);
});
