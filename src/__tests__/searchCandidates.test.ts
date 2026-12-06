import * as migrations from '../storage/migrations';
import { aggregationRepository } from '../repositories/AggregationRepository';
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
    db.prepare(`INSERT INTO aggregation_sources(id,playlist_id,origin_kind,origin_id,legacy_kind,legacy_id,canonical_id,raw_json,normalized_json,decision_json,fingerprint)
      VALUES(?,'p',?,?,?,?,?,?,?,'{}','f')`).run(`s${n}`, kind, `o${n}`, kind === 'live' ? 'channel' : kind, `${id}-${n}`, id, JSON.stringify({ name: title }), JSON.stringify(copy));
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

  it('marks a channel of another country\'s package', async () => {
    expect(await aggregationRepository.search('tf1', { languages: [], countries: ['FR'] })).toEqual([expect.objectContaining({ canonical: 'tf1-de', country: 'DE', preferred: 0 })]);
  });
});
