import * as migrations from '../storage/migrations';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { withArtwork } from '../repositories/DiscoveryRepository';
import { refreshSearchTerms } from '../repositories/searchIndex';
import { ensureCatalogIndexes } from '../storage/catalogIndexes';

type Sqlite = { exec(sql: string): void; prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown; run(...params: unknown[]): unknown } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite };

let db: Sqlite;
let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../storage/catalogParental', () => ({ catalogParental: { allowed: () => false } }));

const key = (title: string) => title.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}+]+/gu, ' ').trim();
let sources = 0;
/** One identity and its sources, each with its country and language. */
function identity(id: string, kind: string, title: string, copies: { country?: string; language?: string }[] = [{}], categories: string[] = []) {
  db.prepare("INSERT INTO canonical_contents(id,kind,title,search_key,metadata_json,status,adult,created_at,updated_at) VALUES(?,?,?,?,'{}','verified',0,'now','now')").run(id, kind, title, key(title));
  for (const copy of copies) {
    const n = ++sources;
    db.prepare(`INSERT INTO aggregation_sources(id,playlist_id,origin_kind,origin_id,legacy_kind,legacy_id,canonical_id,raw_json,normalized_json,name,country,language,decision_json,fingerprint)
      VALUES(?,'p',?,?,?,?,?,'','',?,?,?,'{}','f')`).run(`s${n}`, kind, `o${n}`, kind === 'live' ? 'channel' : kind, `${id}-${n}`, id, title, copy.country ?? null, copy.language ?? null);
  }
  for (const category of categories) db.prepare("INSERT INTO canonical_assignments(canonical_id,category_id,origin,confidence) VALUES(?,?,'rule',90)").run(id, category);
}
const store = () => mockDatabase as Parameters<typeof refreshSearchTerms>[0];

beforeAll(async () => {
  db = new DatabaseSync(':memory:');
  for (let version = 1; version <= migrations.DATABASE_VERSION; version++) db.exec((migrations as unknown as Record<string, string>)[`migrationV${version}`]!);
  mockDatabase = {
    getAllAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).all(...params),
    getFirstAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) ?? null,
    runAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).run(...params),
    execAsync: async (sql: string) => db.exec(sql),
  };
  db.exec("INSERT INTO playlists(id,name,source_kind,sync_status,created_at,updated_at) VALUES('p','p','xtream','ready','now','now')");
  db.exec("INSERT OR IGNORE INTO canonical_categories(id,label_fr,label_en,axis) VALUES('general','Généraliste','General','theme'),('cinema','Cinéma','Movies','theme')");
  // Channels sorting before `canal+` that also start with `canal`: more than the 400 first checked.
  for (let n = 0; n < 450; n++) identity(`canal-${n}`, 'live', `Canal A${String(n).padStart(3, '0')}`);
  identity('canal-plus', 'live', 'CANAL+', [{ country: 'FR', language: 'fr' }, { country: 'FR' }]);
  identity('spider-man', 'movie', 'Spider-Man', [{ language: 'en' }, { language: 'fr' }]);
  identity('france-2', 'live', 'FRANCE 2', [{ country: 'FR' }], ['general']);
  identity('m6-2', 'live', 'M6 Boutique 2', [{ country: 'FR' }], ['general']);
  identity('tf1-de', 'live', 'TF1', [{ country: 'DE' }]);
  identity('film-fr', 'movie', 'Les Visiteurs', [{ language: 'fr' }], ['cinema']);
  identity('film-en', 'movie', 'The Visitors', [{ language: 'en' }], ['cinema']);
  identity('dizi', 'series', 'Diriliş Ertuğrul', [{ language: 'tr' }]);
  identity('trt', 'live', 'TRT 1', [{ language: 'tr', country: 'TR' }]);
  await refreshSearchTerms(store(), (db.prepare('SELECT id FROM canonical_contents').all() as { id: string }[]).map((row) => row.id));
  db.exec('UPDATE search_index_state SET ready=1');
  await ensureCatalogIndexes();
});

describe('search candidates', () => {
  it('finds the exact title past the first 400 identities matching in title order', async () => {
    for (const query of ['canal+', 'canal plus']) {
      const found = await aggregationRepository.search(query, { languages: ['fr'], countries: ['FR'] });
      expect(found[0]).toMatchObject({ canonical: 'canal-plus', kind: 'channel', title: 'CANAL+', copies: 2, preferred: 1, country: 'FR' });
      expect(found.length).toBe(200);
    }
  });

  it('finds a title typed without its spaces', async () => {
    expect((await aggregationRepository.search('spiderman')).map((row) => row.canonical)).toEqual(['spider-man']);
  });

  it('says which identities the viewer marked or watched', async () => {
    db.exec("INSERT INTO canonical_user_state(canonical_id,is_favorite) VALUES('spider-man',1)");
    db.prepare("INSERT INTO watch_history(media_id,media_kind,watched_at) VALUES(?, 'movie', 'now')").run((db.prepare("SELECT legacy_id AS id FROM aggregation_sources WHERE canonical_id='spider-man' LIMIT 1").get() as { id: string }).id);
    expect(await aggregationRepository.search('spider')).toEqual([expect.objectContaining({ canonical: 'spider-man', favorite: 1, watched: 1 })]);
  });

  it('says so too when the mark is on a source: a favorite channel, an episode of the series watched', async () => {
    const legacy = (canonical: string) => (db.prepare('SELECT legacy_id AS id FROM aggregation_sources WHERE canonical_id=? LIMIT 1').get(canonical) as { id: string }).id;
    db.prepare("INSERT INTO channels(id,playlist_id,name,stream_url,is_favorite) VALUES(?,'p','TRT 1','http://x',1)").run(legacy('trt'));
    db.prepare("INSERT INTO series(id,playlist_id,name) VALUES(?,'p','Diriliş Ertuğrul')").run(legacy('dizi'));
    db.prepare("INSERT INTO episodes(id,series_id,season_number,episode_number,name,stream_url) VALUES('ep1',?,1,1,'E1','http://x')").run(legacy('dizi'));
    db.exec("INSERT INTO watch_history(media_id,media_kind,watched_at) VALUES('ep1','episode','now')");
    expect(await aggregationRepository.search('trt')).toEqual([expect.objectContaining({ canonical: 'trt', favorite: 1, watched: 0 })]);
    expect(await aggregationRepository.search('dirilis')).toEqual([expect.objectContaining({ canonical: 'dizi', favorite: 0, watched: 1 })]);
  });

  it('reads a country or a genre the words name besides the title typed', async () => {
    const france2 = await aggregationRepository.search('france 2', { languages: [], countries: ['FR'] });
    expect(france2.find((row) => row.canonical === 'france-2')?.intentOnly).toBeUndefined();
    expect(france2.find((row) => row.canonical === 'm6-2')).toMatchObject({ intentOnly: true });
    const french = await aggregationRepository.search('films français');
    expect(french.map((row) => [row.canonical, row.intentOnly])).toEqual([['film-fr', true]]);
  });

  it('reads channels or series asked for by name', async () => {
    expect((await aggregationRepository.search('séries turques')).map((row) => [row.canonical, row.intentOnly])).toEqual([['dizi', true]]);
    expect((await aggregationRepository.search('chaînes turques')).map((row) => row.canonical)).toEqual(['trt']);
  });

  it('finds the channel airing a programme through an index, not by reading every channel', async () => {
    const sql: string[] = [];
    const recording = { getAllAsync: async (text: string, ...params: unknown[]) => { sql.push(text); return db.prepare(text).all(...params); } };
    await withArtwork(recording as unknown as Parameters<typeof withArtwork>[0], [{ id: 'p1', kind: 'programme', title: 'Journal', subtitle: 'tf1.fr' }]);
    const guide = sql.find((text) => text.includes('tvg_id IN'))!;
    const plan = (db.prepare(`EXPLAIN QUERY PLAN ${guide}`).all('tf1.fr') as { detail: string }[]).map((row) => row.detail).join(' ');
    expect(plan).toContain('USING INDEX idx_channels_tvg');
    expect(plan).not.toMatch(/SCAN channels/);
  });

  it('marks a channel of another country\'s package', async () => {
    expect(await aggregationRepository.search('tf1', { languages: [], countries: ['FR'] })).toEqual([expect.objectContaining({ canonical: 'tf1-de', country: 'DE', preferred: 0 })]);
  });
});
